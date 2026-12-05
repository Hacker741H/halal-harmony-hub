import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { WalletSelect } from "@/components/selects/entity-selects";
import {
  createVehicle,
  updateVehicle,
  VEHICLE_STATUSES,
  VEHICLE_STATUS_LABELS,
  type Vehicle,
  type VehicleStatus,
  type VehicleValues,
} from "@/lib/vehicles.functions";
import { notifyMutationError } from "@/lib/notify-mutation-error";

type Props = {
  vehicle?: Vehicle | null;
  onSuccess: () => void;
};

type VehicleFormState = {
  registration: string;
  brand: string;
  chassis_number: string;
  model: string;
  type: string;
  color: string;
  year: string;
  kilometrage: string;
  status: VehicleStatus;
  purchase_price: string;
  purchase_date: string;
  purchase_wallet_id: string;
  supplier: string;
  driver_id: string;
  engine_number: string;
  description: string;
  photo_url: string;
};

function emptyForm(): VehicleFormState {
  return {
    registration: "",
    brand: "",
    chassis_number: "",
    model: "",
    type: "",
    color: "",
    year: "",
    kilometrage: "0",
    status: "EN_SERVICE",
    purchase_price: "",
    purchase_date: new Date().toISOString().slice(0, 10),
    purchase_wallet_id: "",
    supplier: "",
    driver_id: "",
    engine_number: "",
    description: "",
    photo_url: "",
  };
}

function toVehicleForm(vehicle: Vehicle): VehicleFormState {
  return {
    registration: vehicle.registration,
    brand: vehicle.brand ?? "",
    chassis_number: vehicle.chassis_number ?? "",
    model: vehicle.model ?? "",
    type: vehicle.type ?? "",
    color: vehicle.color ?? "",
    year: vehicle.year?.toString() ?? "",
    kilometrage: vehicle.kilometrage?.toString() ?? "0",
    status: VEHICLE_STATUSES.includes(vehicle.status as VehicleStatus)
      ? (vehicle.status as VehicleStatus)
      : "EN_SERVICE",
    purchase_price: vehicle.purchase_price?.toString() ?? "",
    purchase_date: vehicle.purchase_date ?? new Date().toISOString().slice(0, 10),
    purchase_wallet_id: vehicle.purchase_wallet_id ?? "",
    supplier: vehicle.supplier ?? "",
    driver_id: vehicle.driver_id ?? "",
    engine_number: vehicle.engine_number ?? "",
    description: vehicle.description ?? "",
    photo_url: vehicle.photo_url ?? "",
  };
}

function optionalText(value: string) {
  return value.trim() || null;
}

export default function VehicleForm({ vehicle, onSuccess }: Props) {
  const [form, setForm] = useState<VehicleFormState>(emptyForm);
  const [loading, setLoading] = useState(false);
  const isEditing = Boolean(vehicle);

  useEffect(() => {
    setForm(vehicle ? toVehicleForm(vehicle) : emptyForm());
  }, [vehicle]);

  async function save() {
    if (!form.registration.trim()) {
      toast.error("L'immatriculation est obligatoire.");
      return;
    }

    const purchasePrice = form.purchase_price
      ? Number(form.purchase_price)
      : null;

    if (purchasePrice && !form.purchase_wallet_id) {
      toast.error("Sélectionnez le wallet utilisé pour l'achat.");
      return;
    }

    const values: VehicleValues = {
      registration: form.registration.trim(),
      brand: optionalText(form.brand),
      chassis_number: optionalText(form.chassis_number),
      model: optionalText(form.model),
      type: optionalText(form.type),
      color: optionalText(form.color),
      year: form.year ? Number(form.year) : null,
      kilometrage: form.kilometrage ? Number(form.kilometrage) : null,
      status: form.status,
      purchase_price: purchasePrice,
      purchase_date: form.purchase_date || null,
      purchase_wallet_id: form.purchase_wallet_id || null,
      supplier: optionalText(form.supplier),
      driver_id: form.driver_id || null,
      engine_number: optionalText(form.engine_number),
      description: optionalText(form.description),
      photo_url: optionalText(form.photo_url),
    };

    try {
      setLoading(true);

      if (isEditing && vehicle) {
        await updateVehicle({
          data: {
            id: vehicle.id,
            values,
          },
        });
        toast.success("Véhicule mis à jour.");
      } else {
        await createVehicle({ data: values });
        toast.success("Véhicule créé.");
      }

      onSuccess();
    } catch (error: unknown) {
      console.error(error);
      notifyMutationError(error, "Impossible d'enregistrer le véhicule.");
    } finally {
      setLoading(false);
    }
  }

  const field = (key: keyof VehicleFormState) => ({
    value: form[key],
    onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }),
  });

  return (
    <div className="space-y-5">
      <section className="rounded-xl border p-5">
        <h2 className="mb-1 text-lg font-bold">Le véhicule</h2>
        <p className="mb-4 text-sm text-muted-foreground">Seule l’immatriculation est obligatoire. Le reste peut être complété plus tard.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <Label htmlFor="vehicle-registration">Immatriculation *</Label>
            <Input id="vehicle-registration" autoFocus placeholder="Ex. 1234AB01" {...field("registration")} />
          </div>
          <div>
            <Label htmlFor="vehicle-brand">Marque</Label>
            <Input id="vehicle-brand" placeholder="Ex. HYUNDAI" {...field("brand")} />
          </div>
          <div>
            <Label htmlFor="vehicle-model">Modèle</Label>
            <Input id="vehicle-model" placeholder="Ex. MIGHTY" {...field("model")} />
          </div>
          <div>
            <Label htmlFor="vehicle-type">Type</Label>
            <Input id="vehicle-type" placeholder="Ex. CAMION" {...field("type")} />
          </div>
          <div>
            <Label htmlFor="vehicle-status">Statut</Label>
            <Select value={form.status} onValueChange={(value) => setForm({ ...form, status: value as VehicleStatus })}>
              <SelectTrigger id="vehicle-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {VEHICLE_STATUSES.map((status) => <SelectItem key={status} value={status}>{VEHICLE_STATUS_LABELS[status]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      </section>

      <section className="rounded-xl border p-5">
        <h2 className="mb-1 text-lg font-bold">Achat <span className="text-sm font-normal text-muted-foreground">(facultatif)</span></h2>
        <p className="mb-4 text-sm text-muted-foreground">Si vous indiquez un prix, la dépense est automatiquement enregistrée dans la caisse choisie.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <Label htmlFor="vehicle-purchase-price">Prix d'achat (FCFA)</Label>
            <Input id="vehicle-purchase-price" type="number" min="0" inputMode="numeric" {...field("purchase_price")} />
          </div>
          <div>
            <Label htmlFor="vehicle-purchase-wallet">Payé depuis</Label>
            <WalletSelect
              id="vehicle-purchase-wallet"
              value={form.purchase_wallet_id}
              onValueChange={(value) => setForm({ ...form, purchase_wallet_id: value })}
              placeholder="Choisir la caisse…"
            />
          </div>
          <div>
            <Label htmlFor="vehicle-purchase-date">Date d'achat</Label>
            <Input id="vehicle-purchase-date" type="date" {...field("purchase_date")} />
          </div>
          <div>
            <Label htmlFor="vehicle-supplier">Vendeur</Label>
            <Input id="vehicle-supplier" {...field("supplier")} />
          </div>
        </div>
      </section>

      <details className="rounded-xl border p-5">
        <summary className="cursor-pointer font-semibold">Plus de détails <span className="font-normal text-muted-foreground">(châssis, moteur, année, photo…)</span></summary>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <Label htmlFor="vehicle-year">Année</Label>
            <Input id="vehicle-year" type="number" min="1886" {...field("year")} />
          </div>
          <div>
            <Label htmlFor="vehicle-kilometrage">Kilométrage actuel</Label>
            <Input id="vehicle-kilometrage" type="number" min="0" {...field("kilometrage")} />
          </div>
          <div>
            <Label htmlFor="vehicle-color">Couleur</Label>
            <Input id="vehicle-color" {...field("color")} />
          </div>
          <div>
            <Label htmlFor="vehicle-chassis-number">Numéro de châssis</Label>
            <Input id="vehicle-chassis-number" {...field("chassis_number")} />
          </div>
          <div>
            <Label htmlFor="vehicle-engine-number">Numéro moteur</Label>
            <Input id="vehicle-engine-number" {...field("engine_number")} />
          </div>
          <div>
            <Label htmlFor="vehicle-photo">URL de la photo</Label>
            <Input id="vehicle-photo" type="url" {...field("photo_url")} />
          </div>
          <div className="md:col-span-2">
            <Label htmlFor="vehicle-description">Description</Label>
            <Textarea id="vehicle-description" rows={3} {...field("description")} />
          </div>
        </div>
      </details>

      <Button className="w-full" disabled={loading || !form.registration.trim()} onClick={save}>
        {loading ? "Enregistrement…" : (isEditing ? "Enregistrer les modifications" : "Ajouter le véhicule")}
      </Button>
    </div>
  );
}
