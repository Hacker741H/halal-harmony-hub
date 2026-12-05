import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Récolte express : « aujourd'hui on a récolté 400 kg, vendus à tel client à
 * tel prix, payé (ou pas) dans telle caisse, avec telles dépenses ».
 *
 * Une seule saisie enchaîne côté serveur, avec les droits de l'utilisateur,
 * toutes les étapes officielles du workflow existant :
 *   planifier → démarrer → peser → livrer → (vente confirmée → facture émise
 *   → paiement confirmé) → dépenses → clôture si tout est vendu.
 * Chaque étape passe par la RPC existante : aucune règle métier, aucun
 * contrôle de caisse ni écriture financière n'est contourné.
 *
 * Le même point d'entrée sert à vendre une récolte déjà enregistrée mais pas
 * encore vendue (harvest_id fourni) : on saute alors les étapes de récolte.
 *
 * Si une étape échoue, ce qui a été enregistré reste valide et le résultat
 * indique l'étape bloquante, à terminer depuis la fiche récolte.
 */

const idSchema = z.string().uuid();

const expenseSchema = z.object({
  category: z.string().trim().min(1).max(120),
  amount: z.number().finite().positive(),
  wallet_id: idSchema,
}).strict();

const saleSchema = z.object({
  client_id: idSchema,
  quantity_kg: z.number().finite().positive(),
  price_per_kg: z.number().finite().positive(),
  payment: z.object({
    amount: z.number().finite().positive(),
    wallet_id: idSchema,
  }).strict().nullable(),
}).strict();

const expressHarvestSchema = z.object({
  /** Récolte existante (livrée, pas encore vendue) : on ne fait que la vente et les dépenses. */
  harvest_id: idSchema.nullable(),
  farm_id: idSchema,
  produit: z.string().trim().min(1, "Le produit est obligatoire.").max(120),
  date: z.string().date(),
  weight_kg: z.number().finite().positive().nullable(),
  responsable_employee_id: idSchema.nullable(),
  sale: saleSchema.nullable(),
  expenses: z.array(expenseSchema).max(20),
  notes: z.string().trim().max(2_000).nullable(),
}).strict().superRefine((value, context) => {
  if (!value.harvest_id && value.weight_kg === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["weight_kg"], message: "Indiquez le poids récolté." });
  }
  if (!value.harvest_id && value.sale && value.weight_kg !== null && value.sale.quantity_kg > value.weight_kg) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["sale", "quantity_kg"], message: "On ne peut pas vendre plus que le poids récolté." });
  }
  if (value.sale?.payment && value.sale.payment.amount > Math.round(value.sale.quantity_kg * value.sale.price_per_kg * 100) / 100 + 0.01) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["sale", "payment", "amount"], message: "Le montant payé dépasse le montant de la vente." });
  }
  const today = new Date().toISOString().slice(0, 10);
  if (value.date > today) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["date"], message: "La date de récolte ne peut pas être dans le futur." });
  }
});

export type ExpressHarvestValues = z.infer<typeof expressHarvestSchema>;
export type ExpressHarvestResult = {
  harvestId: string | null;
  saleId: string | null;
  saleNumber: string | null;
  /** Étape qui a échoué, null si tout est enregistré. */
  failedStep: string | null;
  error: string | null;
};

function messageOf(error: unknown) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return "Erreur inconnue.";
}

export const recordExpressHarvest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(expressHarvestSchema)
  .handler(async ({ context, data }): Promise<ExpressHarvestResult> => {
    const supabase = context.supabase;
    let harvestId = data.harvest_id;
    let saleId: string | null = null;
    let saleNumber: string | null = null;
    let deliveredKg = data.weight_kg ?? 0;

    const result = (failedStep: string | null, error: unknown = null): ExpressHarvestResult => ({
      harvestId,
      saleId,
      saleNumber,
      failedStep,
      error: error ? messageOf(error) : null,
    });

    if (!harvestId) {
      // Responsable : celui choisi, sinon le dernier responsable de cette ferme,
      // sinon l'employé lié au compte connecté, sinon le premier employé actif.
      let responsable = data.responsable_employee_id;
      if (!responsable) {
        const { data: last } = await supabase
          .from("harvests")
          .select("responsable_employee_id")
          .eq("farm_id", data.farm_id)
          .not("responsable_employee_id", "is", null)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        responsable = last?.responsable_employee_id ?? null;
      }
      if (!responsable) {
        const { data: anyLast } = await supabase
          .from("harvests")
          .select("responsable_employee_id")
          .not("responsable_employee_id", "is", null)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        responsable = anyLast?.responsable_employee_id ?? null;
      }
      if (!responsable) {
        const { data: employee } = await supabase.from("employees").select("id").order("created_at").limit(1).maybeSingle();
        responsable = employee?.id ?? null;
      }
      if (!responsable) {
        throw new Error("Aucun employé enregistré : ajoutez au moins un employé (responsable de récolte) avant d'enregistrer une récolte.");
      }

      const { data: planned, error: planError } = await supabase.rpc("plan_harvest", {
        p_harvest: {
          farm_id: data.farm_id,
          produit: data.produit,
          planned_date: data.date,
          responsable_employee_id: responsable,
          planning_notes: data.notes,
        },
      });
      if (planError) throw planError;
      if (!planned) throw new Error("La récolte n'a pas été créée.");
      harvestId = planned.id;

      const id = planned.id;
      const steps: Array<[string, () => PromiseLike<{ error: unknown }>]> = [
        ["Démarrage", () => supabase.rpc("start_harvest", { p_harvest_id: id, p_payload: {} })],
        ["Pesée", () => supabase.rpc("record_harvest", {
          p_harvest_id: id,
          p_payload: { poids_recolte_kg: data.weight_kg, observations: data.notes },
        })],
        ["Livraison", () => supabase.rpc("record_harvest_delivery", {
          p_harvest_id: id,
          p_payload: { poids_livre_kg: data.weight_kg },
        })],
      ];
      for (const [label, run] of steps) {
        const { error } = await run();
        if (error) return result(label, error);
      }

      // Les RPC posent la date du jour : on remet la vraie date de récolte
      // (saisie après coup). Simple correction de date, sans effet financier.
      const today = new Date().toISOString().slice(0, 10);
      if (data.date !== today) {
        const { error: dateError } = await supabase
          .from("harvests")
          .update({ date_recolte: data.date, planned_date: data.date })
          .eq("id", id);
        if (dateError) return result("Date de récolte", dateError);
      }
    } else {
      const { data: existing, error: existingError } = await supabase
        .from("harvests")
        .select("id, status, poids_livre_kg")
        .eq("id", harvestId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error("Récolte introuvable.");
      deliveredKg = Number(existing.poids_livre_kg ?? 0);
    }

    const id = harvestId;
    if (!id) return result("Récolte", new Error("Récolte introuvable."));

    // Vente : confirmée → facture émise → paiement confirmé (si payé).
    if (data.sale) {
      const { data: sale, error: saleError } = await supabase.rpc("create_commercial_sale", {
        p_sale: {
          client_id: data.sale.client_id,
          farm_id: data.farm_id,
          business_location_id: null,
          sale_date: data.date,
          reference: null,
          notes: data.notes,
          lines: [{
            description: data.produit,
            quantity: data.sale.quantity_kg,
            unit: "KG",
            unit_price: data.sale.price_per_kg,
            inventory_item_id: null,
            harvest_id: id,
            farm_id: data.farm_id,
          }],
        },
      });
      if (saleError || !sale) return result("Vente", saleError ?? new Error("Vente non créée."));
      saleId = sale.id;
      saleNumber = sale.sale_number;

      const { error: confirmError } = await supabase.rpc("confirm_commercial_sale", { p_sale_id: sale.id });
      if (confirmError) return result("Confirmation de la vente", confirmError);

      const { data: invoice, error: invoiceError } = await supabase.rpc("create_commercial_invoice", {
        p_sale_id: sale.id,
        p_invoice: { due_date: data.date, tax_rate: null, notes: null },
      });
      if (invoiceError || !invoice) return result("Facture", invoiceError ?? new Error("Facture non créée."));
      const { error: issueError } = await supabase.rpc("issue_commercial_invoice", { p_invoice_id: invoice.id });
      if (issueError) return result("Émission de la facture", issueError);

      if (data.sale.payment) {
        const { data: payment, error: paymentError } = await supabase.rpc("create_commercial_invoice_payment", {
          p_invoice_id: invoice.id,
          p_payment: {
            wallet_id: data.sale.payment.wallet_id,
            amount: data.sale.payment.amount,
            payment_date: data.date,
            status: "RECEIVED",
            payment_kind: "PAYMENT",
            reference: null,
            notes: null,
          },
        });
        if (paymentError || !payment) return result("Paiement", paymentError ?? new Error("Paiement non créé."));
        const { error: confirmPaymentError } = await supabase.rpc("confirm_commercial_invoice_payment", { p_payment_id: payment.id });
        if (confirmPaymentError) return result("Confirmation du paiement", confirmPaymentError);
      }
    }

    // Dépenses de la récolte (main-d'œuvre, transport, sacs…) : sortie de caisse réelle.
    for (const expense of data.expenses) {
      const { error } = await supabase.rpc("finance_create_operation", {
        p_operation: {
          type: "EXPENSE",
          wallet_id: expense.wallet_id,
          amount: expense.amount,
          operation_date: data.date,
          category: expense.category,
          description: `Récolte ${data.produit} du ${data.date}`,
          farm_id: data.farm_id,
          harvest_id: id,
          module: "EXPLOITATION",
          module_id: data.farm_id,
          origin: "HARVEST_EXPRESS",
        },
        p_link_module: "EXPLOITATION",
        p_link_record_id: data.farm_id,
      });
      if (error) return result(`Dépense « ${expense.category} »`, error);
    }

    // Tout est vendu : la récolte est clôturée (et la prochaine est proposée
    // si une récurrence est configurée). Sinon elle reste « à vendre ».
    if (data.sale) {
      const { data: sold } = await supabase
        .from("commercial_sale_lines")
        .select("quantity, commercial_sales!inner(status)")
        .eq("harvest_id", id)
        .eq("commercial_sales.status", "CONFIRMED");
      const soldKg = (sold ?? []).reduce((sum, line) => sum + Number(line.quantity), 0);
      if (deliveredKg > 0 && soldKg >= deliveredKg - 0.001) {
        const { error: closeError } = await supabase.rpc("close_harvest", { p_harvest_id: id });
        if (closeError) return result("Clôture", closeError);
      }
    }

    return result(null);
  });

export type HarvestExpressDefaults = {
  produit: string | null;
  responsableEmployeeId: string | null;
  lastPricePerKg: number | null;
  lastClientId: string | null;
};

/** Valeurs proposées par défaut : ce qui a été saisi la dernière fois pour cette ferme. */
export const getHarvestExpressDefaults = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(idSchema)
  .handler(async ({ context, data: farmId }): Promise<HarvestExpressDefaults> => {
    const supabase = context.supabase;
    const [farmResult, harvestResult, lineResult] = await Promise.all([
      supabase.from("farms").select("type_culture, prix_kg").eq("id", farmId).maybeSingle(),
      supabase
        .from("harvests")
        .select("produit, responsable_employee_id")
        .eq("farm_id", farmId)
        .neq("status", "CANCELLED")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("commercial_sale_lines")
        .select("unit_price, created_at, commercial_sales!inner(client_id, status)")
        .not("harvest_id", "is", null)
        .eq("farm_id", farmId)
        .eq("commercial_sales.status", "CONFIRMED")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    const line = lineResult.data;
    return {
      produit: harvestResult.data?.produit ?? farmResult.data?.type_culture ?? null,
      responsableEmployeeId: harvestResult.data?.responsable_employee_id ?? null,
      lastPricePerKg: line ? Number(line.unit_price) : farmResult.data?.prix_kg ? Number(farmResult.data.prix_kg) : null,
      lastClientId: line?.commercial_sales?.client_id ?? null,
    };
  });

export type FarmHarvestSummary = {
  harvestedKg: number;
  soldKg: number;
  unsoldHarvests: number;
  salesAmount: number;
  receivedAmount: number;
  dueAmount: number;
  expensesAmount: number;
  profit: number;
};

/**
 * Bilan d'une ferme : poids récolté, ventes (circuit actuel + ancien circuit
 * direct), encaissé, reste à encaisser, dépenses, bénéfice.
 */
export const getFarmHarvestSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(idSchema)
  .handler(async ({ context, data: farmId }): Promise<FarmHarvestSummary> => {
    const supabase = context.supabase;
    const [harvestsResult, linesResult, expensesResult] = await Promise.all([
      supabase.from("harvests").select("id, status, poids_livre_kg, poids_recolte_kg, quantite_kg, montant_total").eq("farm_id", farmId),
      supabase
        .from("commercial_sale_lines")
        .select("sale_id, harvest_id, quantity, line_total, commercial_sales!inner(status)")
        .eq("farm_id", farmId)
        .not("harvest_id", "is", null)
        .eq("commercial_sales.status", "CONFIRMED"),
      supabase.from("finance_operations").select("amount, status").eq("farm_id", farmId).eq("type", "EXPENSE"),
    ]);
    for (const res of [harvestsResult, linesResult, expensesResult]) if (res.error) throw res.error;

    const harvests = (harvestsResult.data ?? []).filter((harvest) => harvest.status !== "CANCELLED");
    const lines = linesResult.data ?? [];
    const saleIds = [...new Set(lines.map((line) => line.sale_id))];

    const [invoicesResult, paymentsResult] = saleIds.length
      ? await Promise.all([
        supabase.from("commercial_invoices").select("sale_id, total_amount, status").in("sale_id", saleIds),
        supabase.from("commercial_invoice_payments").select("sale_id, amount, status").in("sale_id", saleIds),
      ])
      : [{ data: [], error: null }, { data: [], error: null }];
    if (invoicesResult.error) throw invoicesResult.error;
    if (paymentsResult.error) throw paymentsResult.error;

    const soldByHarvest = new Map<string, number>();
    for (const line of lines) {
      if (line.harvest_id) soldByHarvest.set(line.harvest_id, (soldByHarvest.get(line.harvest_id) ?? 0) + Number(line.quantity));
    }

    const legacySales = harvests.filter((harvest) => harvest.montant_total !== null);
    const legacyAmount = legacySales.reduce((sum, harvest) => sum + Number(harvest.montant_total), 0);
    const gfcAmount = lines.reduce((sum, line) => sum + Number(line.line_total), 0);
    const invoiced = (invoicesResult.data ?? []).filter((invoice) => invoice.status !== "CANCELLED")
      .reduce((sum, invoice) => sum + Number(invoice.total_amount), 0);
    const received = (paymentsResult.data ?? []).filter((payment) => payment.status === "CONFIRMED")
      .reduce((sum, payment) => sum + Number(payment.amount), 0);
    const expenses = (expensesResult.data ?? []).filter((expense) => expense.status !== "CANCELLED")
      .reduce((sum, expense) => sum + Number(expense.amount), 0);

    const salesAmount = gfcAmount + legacyAmount;
    return {
      harvestedKg: harvests.reduce((sum, harvest) => sum + Number(harvest.poids_recolte_kg ?? harvest.quantite_kg ?? 0), 0),
      soldKg: [...soldByHarvest.values()].reduce((a, b) => a + b, 0) + legacySales.reduce((sum, harvest) => sum + Number(harvest.quantite_kg ?? 0), 0),
      unsoldHarvests: harvests.filter((harvest) =>
        (harvest.status === "DELIVERED" || harvest.status === "CLOSED")
        && Number(harvest.poids_livre_kg ?? 0) - (soldByHarvest.get(harvest.id) ?? 0) > 0.001
        && harvest.montant_total === null,
      ).length,
      salesAmount,
      // L'ancien circuit direct créditait la caisse immédiatement : encaissé.
      receivedAmount: received + legacyAmount,
      dueAmount: Math.max(0, invoiced - received),
      expensesAmount: expenses,
      profit: salesAmount - expenses,
    };
  });

export type UnsoldHarvest = {
  id: string;
  farmId: string;
  farmName: string | null;
  produit: string;
  date: string | null;
  remainingKg: number;
};

/** Récoltes livrées dont une partie n'est pas encore vendue (toutes fermes). */
export const getUnsoldHarvests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<UnsoldHarvest[]> => {
    const supabase = context.supabase;
    const [harvestsResult, linesResult, legacyResult] = await Promise.all([
      supabase
        .from("harvests")
        .select("id, farm_id, produit, date_recolte, planned_date, poids_livre_kg, farms (nom)")
        .in("status", ["DELIVERED", "CLOSED"])
        .order("date_recolte", { ascending: false }),
      supabase
        .from("commercial_sale_lines")
        .select("harvest_id, quantity, commercial_sales!inner(status)")
        .not("harvest_id", "is", null)
        .eq("commercial_sales.status", "CONFIRMED"),
      supabase.from("finance_harvest_links").select("harvest_id"),
    ]);
    if (harvestsResult.error) throw harvestsResult.error;
    if (linesResult.error) throw linesResult.error;

    const sold = new Map<string, number>();
    for (const line of linesResult.data ?? []) {
      if (line.harvest_id) sold.set(line.harvest_id, (sold.get(line.harvest_id) ?? 0) + Number(line.quantity));
    }
    const legacy = new Set((legacyResult.data ?? []).map((row) => row.harvest_id));

    return (harvestsResult.data ?? [])
      .filter((harvest) => !legacy.has(harvest.id))
      .map((harvest) => ({
        id: harvest.id,
        farmId: harvest.farm_id,
        farmName: (harvest.farms as { nom?: string } | null)?.nom ?? null,
        produit: harvest.produit,
        date: harvest.date_recolte ?? harvest.planned_date,
        remainingKg: Math.round((Number(harvest.poids_livre_kg ?? 0) - (sold.get(harvest.id) ?? 0)) * 1000) / 1000,
      }))
      .filter((harvest) => harvest.remainingKg > 0.001);
  });
