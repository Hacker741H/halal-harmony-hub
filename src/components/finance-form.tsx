import { useEffect, useState } from "react";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WalletSelect } from "@/components/selects/entity-selects";

import {
  createFinanceOperation,
  updateFinanceOperation,
  type FinanceOperation,
} from "@/lib/finance.functions";
import { formatXOF } from "@/lib/format";
import { notifyMutationError } from "@/lib/notify-mutation-error";
import { cn } from "@/lib/utils";

type FinanceType =
  | "REVENUE"
  | "EXPENSE"
  | "DEPOSIT";

type Props = {
  onSuccess: () => void;
  operation?: FinanceOperation | null;
  defaultType?: FinanceType;
};

/** Catégories les plus utilisées, proposées en un clic (le champ reste libre). */
const QUICK_CATEGORIES: Record<FinanceType, string[]> = {
  EXPENSE: ["Carburant", "Péage", "Entretien", "Réparation", "Salaire", "Achat de stock", "Loyer", "Divers"],
  REVENUE: ["Recette", "Transport", "Vente", "Location"],
  DEPOSIT: ["Versement", "Apport"],
};

const SUBMIT_LABELS: Record<FinanceType, string> = {
  REVENUE: "Enregistrer la recette",
  EXPENSE: "Enregistrer la dépense",
  DEPOSIT: "Enregistrer le versement",
};

const today = () => new Date().toISOString().substring(0, 10);
const walletMemoryKey = (type: FinanceType) => `finance-form:last-wallet:${type}`;

function rememberedWallet(type: FinanceType) {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(walletMemoryKey(type)) ?? "";
}

function emptyForm(type: FinanceType) {
  return {
    wallet_id: rememberedWallet(type),
    type,
    amount: "",
    category: "",
    description: "",
    operation_date: today(),
    reference: "",
  };
}

export function FinanceForm({
  onSuccess,
  operation,
  defaultType = "REVENUE",
}: Props) {
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState(() => emptyForm(defaultType));

  useEffect(() => {
    if (!operation) {
      setForm(emptyForm(defaultType));
      return;
    }

    setForm({
      wallet_id: operation.wallet_id,
      type:
        operation.type === "REVENUE" ||
        operation.type === "EXPENSE" ||
        operation.type === "DEPOSIT"
          ? operation.type
          : defaultType,
      amount: String(operation.amount),
      category: operation.category ?? "",
      description: operation.description ?? "",
      operation_date: operation.operation_date ?? today(),
      reference: operation.reference ?? "",
    });
  }, [operation, defaultType]);

  const isEditing = !!operation;
  const type = form.type as FinanceType;

  async function save() {
    if (!form.wallet_id) {
      toast.error("Choisissez la caisse.");
      return;
    }

    if (!form.amount || Number(form.amount) <= 0) {
      toast.error("Indiquez un montant supérieur à zéro.");
      return;
    }

    try {
      setLoading(true);

      const values = {
        wallet_id: form.wallet_id,
        type: form.type,
        amount: Number(form.amount),
        category: form.category.trim() || null,
        description: form.description.trim() || null,
        operation_date: form.operation_date,
        reference: form.reference.trim() || null,
      };

      if (isEditing && operation) {
        await updateFinanceOperation({ data: { id: operation.id, values } });
        toast.success("Opération mise à jour.");
      } else {
        await createFinanceOperation({ data: { operation: values } });
        toast.success("Opération enregistrée.");
        window.localStorage.setItem(walletMemoryKey(type), form.wallet_id);
      }

      setForm(emptyForm(defaultType));
      onSuccess();
    } catch (error) {
      console.error(error);
      notifyMutationError(error, "Une erreur est survenue.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <Label htmlFor="finance-amount">Montant (FCFA)</Label>
          <Input
            id="finance-amount"
            type="number"
            inputMode="numeric"
            min="0"
            autoFocus={!isEditing}
            placeholder="0"
            className="text-lg font-semibold"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") void save(); }}
          />
        </div>

        <div>
          <Label htmlFor="finance-wallet">{type === "EXPENSE" ? "Payé depuis" : "Reçu dans"}</Label>
          <WalletSelect
            id="finance-wallet"
            value={form.wallet_id}
            onValueChange={(value) => setForm({ ...form, wallet_id: value })}
            placeholder="Choisir la caisse…"
          />
        </div>

        <div className="md:col-span-2">
          <Label htmlFor="finance-category">Catégorie</Label>
          <div className="mb-2 mt-1 flex flex-wrap gap-2">
            {QUICK_CATEGORIES[type]?.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => setForm({ ...form, category })}
                className={cn(
                  "rounded-full border px-3 py-1 text-sm transition-colors",
                  form.category === category ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {category}
              </button>
            ))}
          </div>
          <Input
            id="finance-category"
            placeholder="Ou tapez une autre catégorie"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          />
        </div>

        <div>
          <Label htmlFor="finance-description">Note</Label>
          <Input
            id="finance-description"
            placeholder={type === "EXPENSE" ? "Ex : gasoil camion KIA" : "Ex : recette moto 001"}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </div>

        <div>
          <Label htmlFor="finance-date">Date</Label>
          <Input
            id="finance-date"
            type="date"
            value={form.operation_date}
            onChange={(e) => setForm({ ...form, operation_date: e.target.value })}
          />
        </div>
      </div>

      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer text-sm font-medium">
          Référence de dossier <span className="font-normal text-muted-foreground">(facultatif)</span>
        </summary>
        <Input
          id="finance-reference"
          className="mt-3"
          placeholder="Ex : DEP-2026-0001"
          value={form.reference}
          onChange={(e) => setForm({ ...form, reference: e.target.value })}
        />
        <p className="mt-1 text-xs text-muted-foreground">Utilisez la même référence sur plusieurs opérations pour les regrouper dans la fiche Finance.</p>
      </details>

      <Button className="w-full" size="lg" disabled={loading} onClick={save}>
        {loading
          ? "Enregistrement…"
          : isEditing
            ? "Mettre à jour l'opération"
            : `${SUBMIT_LABELS[type] ?? "Enregistrer"}${Number(form.amount) > 0 ? ` · ${formatXOF(Number(form.amount))}` : ""}`}
      </Button>
    </div>
  );
}
