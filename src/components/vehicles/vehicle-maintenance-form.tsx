import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { VehicleSelect, WalletSelect } from "@/components/selects/entity-selects";
import {
  createVehicleMaintenance,
  getVehicleMaintenanceFinanceOperation,
  updateVehicleMaintenance,
  type VehicleMaintenance,
} from "@/lib/vehicles.functions";
import { notifyMutationError } from "@/lib/notify-mutation-error";
import { cn } from "@/lib/utils";

type Props = {
  /** Véhicule concerné. Absent : l'utilisateur le choisit dans le formulaire. */
  vehicleId?: string;
  maintenance?: VehicleMaintenance | null;
  onSuccess: () => void;
  onCancel: () => void;
};

const QUICK_TYPES = ["Vidange", "Pneus", "Freins", "Batterie", "Réparation", "Visite technique", "Lavage"];
const LAST_WALLET_KEY = "vehicle-maintenance:last-wallet";

function rememberedWallet() {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(LAST_WALLET_KEY) ?? "";
}

export function VehicleMaintenanceForm({
  vehicleId: fixedVehicleId,
  maintenance,
  onSuccess,
  onCancel,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [vehicleId, setVehicleId] = useState(fixedVehicleId ?? maintenance?.entity_id ?? "");
  const [date, setDate] = useState(maintenance?.date ?? new Date().toISOString().slice(0, 10));
  const [type, setType] = useState(maintenance?.type ?? "");
  const [cost, setCost] = useState(maintenance?.cout?.toString() ?? "");
  const [kilometrage, setKilometrage] = useState(
    maintenance?.kilometrage?.toString() ?? "",
  );
  const [provider, setProvider] = useState(maintenance?.prestataire ?? "");
  const [notes, setNotes] = useState(maintenance?.notes ?? "");
  const [walletId, setWalletId] = useState(() => (maintenance ? "" : rememberedWallet()));

  const { data: financeOperation } = useQuery({
    queryKey: ["vehicle-maintenance-finance", maintenance?.id],
    queryFn: () =>
      getVehicleMaintenanceFinanceOperation({ data: maintenance!.id }),
    enabled: Boolean(maintenance),
  });

  useEffect(() => {
    if (maintenance) setWalletId(financeOperation?.wallet_id ?? "");
  }, [financeOperation?.wallet_id, maintenance]);

  async function save() {
    const numericCost = cost ? Number(cost) : 0;
    const numericKilometrage = kilometrage ? Number(kilometrage) : null;

    if (!vehicleId) {
      toast.error("Choisissez le véhicule.");
      return;
    }
    if (!date || !type.trim()) {
      toast.error("La date et le type d'entretien sont obligatoires.");
      return;
    }
    if (!Number.isFinite(numericCost) || numericCost < 0) {
      toast.error("Le coût doit être un montant valide.");
      return;
    }
    if (
      numericKilometrage !== null &&
      (!Number.isInteger(numericKilometrage) || numericKilometrage < 0)
    ) {
      toast.error("Le kilométrage doit être un entier positif.");
      return;
    }
    if (numericCost > 0 && !walletId) {
      toast.error("Choisissez la caisse qui paie cet entretien.");
      return;
    }

    const values = {
      vehicle_id: vehicleId,
      date,
      type: type.trim(),
      cout: numericCost,
      kilometrage: numericKilometrage,
      prestataire: provider.trim() || null,
      notes: notes.trim() || null,
      wallet_id: numericCost > 0 ? walletId : null,
    };

    try {
      setLoading(true);
      if (maintenance) {
        await updateVehicleMaintenance({
          data: { id: maintenance.id, ...values },
        });
        toast.success("Entretien mis à jour.");
      } else {
        await createVehicleMaintenance({ data: values });
        toast.success("Entretien ajouté.");
        if (values.wallet_id) window.localStorage.setItem(LAST_WALLET_KEY, values.wallet_id);
      }
      onSuccess();
    } catch (error) {
      console.error(error);
      notifyMutationError(error, "Impossible d'enregistrer l'entretien.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        {!fixedVehicleId && !maintenance ? (
          <div className="md:col-span-2">
            <Label>Véhicule</Label>
            <VehicleSelect value={vehicleId} onValueChange={setVehicleId} placeholder="Choisir le véhicule" />
          </div>
        ) : null}
        <div className="md:col-span-2">
          <Label htmlFor="vehicle-maintenance-type">Type d'entretien</Label>
          <div className="mb-2 mt-1 flex flex-wrap gap-2">
            {QUICK_TYPES.map((quickType) => (
              <button
                key={quickType}
                type="button"
                onClick={() => setType(quickType)}
                className={cn(
                  "rounded-full border px-3 py-1 text-sm transition-colors",
                  type === quickType ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {quickType}
              </button>
            ))}
          </div>
          <Input id="vehicle-maintenance-type" placeholder="Ou tapez un autre type" value={type} onChange={(event) => setType(event.target.value)} />
        </div>
        <div>
          <Label htmlFor="vehicle-maintenance-cost">Coût (FCFA)</Label>
          <Input id="vehicle-maintenance-cost" type="number" min="0" inputMode="numeric" value={cost} onChange={(event) => setCost(event.target.value)} />
        </div>
        <div>
          <Label htmlFor="vehicle-maintenance-wallet">Payé depuis</Label>
          <WalletSelect
            id="vehicle-maintenance-wallet"
            value={walletId}
            onValueChange={setWalletId}
            disabled={Number(cost || 0) <= 0}
            placeholder="Choisir la caisse"
          />
          <p className="mt-1 text-xs text-muted-foreground">
            La dépense est enregistrée automatiquement dans cette caisse.
          </p>
        </div>
        <div>
          <Label htmlFor="vehicle-maintenance-date">Date</Label>
          <Input id="vehicle-maintenance-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        <div>
          <Label htmlFor="vehicle-maintenance-provider">Garage / prestataire</Label>
          <Input id="vehicle-maintenance-provider" value={provider} onChange={(event) => setProvider(event.target.value)} />
        </div>
      </div>

      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer text-sm font-medium">Kilométrage et notes <span className="font-normal text-muted-foreground">(facultatif)</span></summary>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div>
            <Label htmlFor="vehicle-maintenance-kilometrage">Kilométrage</Label>
            <Input id="vehicle-maintenance-kilometrage" type="number" min="0" value={kilometrage} onChange={(event) => setKilometrage(event.target.value)} />
          </div>
          <div className="md:col-span-2">
            <Label htmlFor="vehicle-maintenance-notes">Notes</Label>
            <Textarea id="vehicle-maintenance-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
          </div>
        </div>
      </details>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={loading}>
          Annuler
        </Button>
        <Button type="button" onClick={save} disabled={loading}>
          {loading ? "Enregistrement..." : maintenance ? "Mettre à jour" : "Ajouter l'entretien"}
        </Button>
      </div>
    </div>
  );
}
