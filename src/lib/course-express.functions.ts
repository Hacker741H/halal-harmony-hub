import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { COURSE_EXPENSE_CATEGORIES, COURSE_PRICING_MODES } from "@/lib/courses.functions";

/**
 * Saisie express d'une Course déjà effectuée.
 *
 * Enchaîne, côté serveur et avec les droits de l'utilisateur, toutes les étapes
 * du workflow existant (création → planification → départ → livraison → dépenses
 * validées → facture émise → paiement confirmé). Chaque étape passe par la RPC
 * officielle : aucune règle métier, aucun contrôle de wallet ni écriture
 * financière n'est contourné.
 *
 * Si une étape échoue, la Course reste créée et le message indique l'étape
 * bloquante : il suffit de la terminer depuis la fiche Course.
 */

const idSchema = z.string().uuid();
const dateTimeSchema = z.string().datetime({ offset: true });

const expressExpenseSchema = z.object({
  category: z.enum(COURSE_EXPENSE_CATEGORIES),
  amount: z.number().finite().positive(),
  wallet_id: idSchema,
  description: z.string().trim().max(500).nullable(),
}).strict();

const expressCourseSchema = z.object({
  client_id: idSchema,
  vehicle_id: idSchema,
  driver_id: idSchema,
  departure_location: z.string().trim().min(1, "Le lieu de chargement est obligatoire.").max(500),
  destination_location: z.string().trim().max(500).nullable(),
  cargo_description: z.string().trim().min(1, "La marchandise est obligatoire.").max(500),
  departed_at: dateTimeSchema,
  arrived_at: dateTimeSchema,
  pricing_mode: z.enum(COURSE_PRICING_MODES),
  cargo_weight_kg: z.number().finite().min(0).nullable(),
  unit_rate: z.number().finite().min(0).nullable(),
  flat_amount: z.number().finite().min(0).nullable(),
  end_odometer: z.number().finite().min(0).nullable(),
  expenses: z.array(expressExpenseSchema).max(20),
  payment: z.object({
    amount: z.number().finite().positive(),
    wallet_id: idSchema,
  }).strict().nullable(),
  notes: z.string().trim().max(2_000).nullable(),
}).strict().superRefine((value, context) => {
  if (new Date(value.arrived_at).getTime() < new Date(value.departed_at).getTime()) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["arrived_at"], message: "Le retour doit être après le départ." });
  }
  if (new Date(value.arrived_at).getTime() > Date.now() + 5 * 60_000) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["arrived_at"], message: "La saisie express concerne une Course déjà revenue : la date de retour ne peut pas être dans le futur." });
  }
  if (value.pricing_mode === "FLAT" && value.flat_amount === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["flat_amount"], message: "Indiquez le montant du transport." });
  }
  if (value.pricing_mode !== "FLAT" && (value.cargo_weight_kg === null || value.unit_rate === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["unit_rate"], message: "Indiquez le poids et le tarif." });
  }
});

export type ExpressCourseValues = z.infer<typeof expressCourseSchema>;
export type ExpressCourseResult = {
  courseId: string;
  missionNumber: string;
  /** Étape qui a échoué, null si tout est enregistré. */
  failedStep: string | null;
  error: string | null;
};

function messageOf(error: unknown) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return "Erreur inconnue.";
}

export const recordExpressCourse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(expressCourseSchema)
  .handler(async ({ context, data }): Promise<ExpressCourseResult> => {
    const supabase = context.supabase;
    const day = data.arrived_at.slice(0, 10);

    // Une Course doit avoir une arrivée prévue strictement postérieure au départ.
    const plannedArrival = new Date(data.arrived_at).getTime() > new Date(data.departed_at).getTime()
      ? data.arrived_at
      : new Date(new Date(data.departed_at).getTime() + 60_000).toISOString();

    // 1. Création (avec le montant réel du transport)
    const { data: course, error: createError } = await supabase.rpc("create_transport_mission", {
      p_mission: {
        client_id: data.client_id,
        vehicle_id: data.vehicle_id,
        driver_id: data.driver_id,
        departure_location: data.departure_location,
        destination_location: data.destination_location,
        cargo_description: data.cargo_description,
        cargo_weight_kg: data.cargo_weight_kg,
        planned_departure_at: data.departed_at,
        planned_arrival_at: plannedArrival,
        pricing_mode: data.pricing_mode,
        unit_rate: data.pricing_mode === "FLAT" ? null : data.unit_rate,
        actual_transport_amount: data.pricing_mode === "FLAT" ? data.flat_amount : null,
        notes: data.notes,
      },
    });
    if (createError) throw createError;
    if (!course) throw new Error("La Course n'a pas été créée.");

    const result = (failedStep: string | null, error: unknown = null): ExpressCourseResult => ({
      courseId: course.id,
      missionNumber: course.mission_number,
      failedStep,
      error: error ? messageOf(error) : null,
    });

    const steps: Array<[string, () => PromiseLike<{ error: unknown }>]> = [
      // Véhicule et chauffeur sont déjà affectés à la création : on passe en « Planifiée ».
      ["Planification", () => course.status === "PLANNED"
        ? Promise.resolve({ error: null })
        : supabase.rpc("set_transport_mission_status", { p_mission_id: course.id, p_status: "PLANNED" })],
      ["Départ", () => supabase.rpc("confirm_transport_departure", {
        p_mission_id: course.id,
        p_departure: { actual_departure_at: data.departed_at, start_odometer: null },
      })],
      ["Livraison", () => supabase.rpc("confirm_transport_delivery", {
        p_mission_id: course.id,
        p_delivery: {
          delivery_status: "DELIVERED",
          actual_arrival_at: data.arrived_at,
          end_odometer: data.end_odometer,
          recipient_name: null,
          notes: null,
          reservations: null,
          delivery_document_id: null,
        },
      })],
    ];

    for (const [label, run] of steps) {
      const { error } = await run();
      if (error) return result(label, error);
    }

    // 2. Dépenses : créées puis validées (mouvement wallet réel)
    for (const expense of data.expenses) {
      const { data: created, error } = await supabase.rpc("create_transport_mission_expense", {
        p_mission_id: course.id,
        p_expense: {
          wallet_id: expense.wallet_id,
          category: expense.category,
          amount: expense.amount,
          expense_date: day,
          status: "ENGAGED",
          description: expense.description,
          receipt_document_id: null,
        },
      });
      if (error || !created) return result("Dépense", error ?? new Error("Dépense non créée."));
      const { error: confirmError } = await supabase.rpc("confirm_transport_mission_expense", { p_expense_id: created.id });
      if (confirmError) return result("Validation dépense", confirmError);
    }

    // 3. Facture émise + paiement confirmé (si le client a payé)
    if (data.payment) {
      const { data: invoice, error: invoiceError } = await supabase.rpc("create_transport_invoice", {
        p_mission_id: course.id,
        p_invoice: { subtotal_amount: null, tax_rate: null, due_date: day, notes: null },
      });
      if (invoiceError || !invoice) return result("Facture", invoiceError ?? new Error("Facture non créée."));
      const { error: issueError } = await supabase.rpc("issue_transport_invoice", { p_invoice_id: invoice.id });
      if (issueError) return result("Émission facture", issueError);

      const { data: payment, error: paymentError } = await supabase.rpc("create_transport_invoice_payment", {
        p_invoice_id: invoice.id,
        p_payment: {
          wallet_id: data.payment.wallet_id,
          amount: data.payment.amount,
          payment_date: day,
          payment_kind: "PAYMENT",
          reference: null,
          notes: null,
        },
      });
      if (paymentError || !payment) return result("Paiement", paymentError ?? new Error("Paiement non créé."));
      const { error: confirmPaymentError } = await supabase.rpc("confirm_transport_invoice_payment", { p_payment_id: payment.id });
      if (confirmPaymentError) return result("Confirmation paiement", confirmPaymentError);
    }

    return result(null);
  });
