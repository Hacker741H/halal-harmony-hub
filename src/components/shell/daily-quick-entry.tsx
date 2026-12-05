import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeftRight, Sprout, TrendingDown, TrendingUp, Wrench, Zap, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { CourseExpressForm } from "@/components/courses/course-express-form";
import { FinanceForm } from "@/components/finance-form";
import { HarvestExpressForm } from "@/components/harvest/harvest-express-form";
import { TransferForm } from "@/components/finance/forms/TransferForm";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VehicleMaintenanceForm } from "@/components/vehicles/vehicle-maintenance-form";
import { usePermissions } from "@/hooks/use-permissions";
import { cn } from "@/lib/utils";

type EntryKind = "course" | "harvest" | "expense" | "revenue" | "maintenance" | "transfer";

type Entry = {
  kind: EntryKind;
  label: string;
  hint: string;
  icon: LucideIcon;
  tone: string;
  title: string;
  description: string;
};

const ENTRIES: Entry[] = [
  { kind: "course", label: "Course revenue", hint: "Tout en une fois", icon: Zap, tone: "bg-primary text-primary-foreground hover:bg-primary/90", title: "Course revenue — tout enregistrer en une fois", description: "Départ, livraison, dépenses, facture et paiement sont enregistrés d'un seul clic." },
  { kind: "harvest", label: "Récolte", hint: "Poids, vente, paiement", icon: Sprout, tone: "bg-success text-success-foreground hover:bg-success/90", title: "Enregistrer une récolte", description: "Récolte, vente, facture, paiement et dépenses enregistrés d'un seul clic." },
  { kind: "expense", label: "Dépense", hint: "Carburant, salaire…", icon: TrendingDown, tone: "border bg-surface hover:bg-surface-hover", title: "Nouvelle dépense", description: "L'argent sort de la caisse choisie." },
  { kind: "revenue", label: "Recette", hint: "Argent reçu", icon: TrendingUp, tone: "border bg-surface hover:bg-surface-hover", title: "Nouvelle recette", description: "L'argent entre dans la caisse choisie." },
  { kind: "maintenance", label: "Entretien", hint: "Vidange, pneus…", icon: Wrench, tone: "border bg-surface hover:bg-surface-hover", title: "Entretien véhicule", description: "Le coût est enregistré comme dépense automatiquement." },
  { kind: "transfer", label: "Transfert", hint: "Entre deux caisses", icon: ArrowLeftRight, tone: "border bg-surface hover:bg-surface-hover", title: "Transfert entre caisses", description: "Déplacez de l'argent d'une caisse à une autre." },
];

/**
 * Barre de saisie du quotidien : les opérations les plus fréquentes
 * s'ouvrent directement dans une fenêtre, sans changer de page.
 */
export function DailyQuickEntry() {
  const [open, setOpen] = useState<EntryKind | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const entries = ENTRIES.filter((entry) =>
    (entry.kind !== "course" || can("missions.create")) && (entry.kind !== "harvest" || can("harvests.manage")),
  );
  const active = ENTRIES.find((entry) => entry.kind === open) ?? null;

  function done() {
    setOpen(null);
    void queryClient.invalidateQueries();
  }

  let form: ReactNode = null;
  if (open === "course") {
    form = <CourseExpressForm onDone={(result) => { done(); void navigate({ to: "/courses/$courseId", params: { courseId: result.courseId } }); }} />;
  } else if (open === "harvest") {
    form = <HarvestExpressForm onDone={done} />;
  } else if (open === "expense") {
    form = <FinanceForm defaultType="EXPENSE" onSuccess={done} />;
  } else if (open === "revenue") {
    form = <FinanceForm defaultType="REVENUE" onSuccess={done} />;
  } else if (open === "maintenance") {
    form = <VehicleMaintenanceForm onSuccess={done} onCancel={() => setOpen(null)} />;
  } else if (open === "transfer") {
    form = <TransferForm onSuccess={done} />;
  }

  return (
    <section aria-labelledby="daily-quick-entry-title" className="rounded-2xl border bg-surface-elevated/60 p-4 sm:p-5">
      <h2 id="daily-quick-entry-title" className="mb-3 text-sm font-semibold text-muted-foreground">Enregistrer</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {entries.map((entry) => {
          const Icon = entry.icon;
          return (
            <button
              key={entry.kind}
              type="button"
              onClick={() => setOpen(entry.kind)}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                entry.tone,
              )}
            >
              <Icon className="size-5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block font-semibold leading-tight">{entry.label}</span>
                <span className="block truncate text-xs opacity-75">{entry.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      <Dialog open={open !== null} onOpenChange={(value) => { if (!value) setOpen(null); }}>
        <DialogContent className={cn("max-h-[92vh] overflow-y-auto", open === "course" ? "max-w-4xl" : open === "harvest" ? "max-w-3xl" : "max-w-2xl")}>
          {active ? (
            <DialogHeader>
              <DialogTitle>{active.title}</DialogTitle>
              <DialogDescription>{active.description}</DialogDescription>
            </DialogHeader>
          ) : null}
          {form}
        </DialogContent>
      </Dialog>
    </section>
  );
}
