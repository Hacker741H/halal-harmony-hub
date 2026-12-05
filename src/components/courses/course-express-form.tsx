import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Zap } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { ClientSelect, DriverSelect, VehicleSelect, WalletSelect } from "@/components/selects/entity-selects";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { recordExpressCourse, type ExpressCourseResult } from "@/lib/course-express.functions";
import { COURSE_EXPENSE_CATEGORIES, COURSE_EXPENSE_CATEGORY_LABELS, COURSE_PRICING_MODE_LABELS, COURSE_PRICING_MODES } from "@/lib/courses.functions";
import { formatXOF } from "@/lib/format";

type ExpenseCategory = (typeof COURSE_EXPENSE_CATEGORIES)[number];
type PricingMode = (typeof COURSE_PRICING_MODES)[number];
type ExpenseRow = { key: number; category: ExpenseCategory; amount: string; walletId: string };

const LAST_WALLET_KEY = "course-express:last-wallet";

function localNow(offsetHours = 0) {
  const date = new Date(Date.now() + offsetHours * 3_600_000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function num(value: string) { return value.trim() ? Number(value) : null; }

function rememberedWallet() {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(LAST_WALLET_KEY) ?? "";
}

/**
 * Formulaire unique pour enregistrer une Course déjà revenue :
 * tout le cycle (affectation, départ, livraison, dépenses, facture, paiement)
 * est enregistré en un clic.
 */
export function CourseExpressForm({ onDone }: { onDone: (result: ExpressCourseResult) => void }) {
  const queryClient = useQueryClient();
  const [clientId, setClientId] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [driverId, setDriverId] = useState("");
  const [departure, setDeparture] = useState("");
  const [destination, setDestination] = useState("");
  const [cargo, setCargo] = useState("");
  const [departedAt, setDepartedAt] = useState(() => localNow(-8));
  const [arrivedAt, setArrivedAt] = useState(() => localNow());
  const [pricingMode, setPricingMode] = useState<PricingMode>("FLAT");
  const [flatAmount, setFlatAmount] = useState("");
  const [weightKg, setWeightKg] = useState("");
  const [unitRate, setUnitRate] = useState("");
  const [endOdometer, setEndOdometer] = useState("");
  const [notes, setNotes] = useState("");
  const [defaultWallet] = useState(rememberedWallet);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([{ key: 1, category: "FUEL", amount: "", walletId: defaultWallet }]);
  const [paid, setPaid] = useState<"FULL" | "PARTIAL" | "NONE">("FULL");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentWallet, setPaymentWallet] = useState(defaultWallet);
  const [error, setError] = useState<string | null>(null);

  const transportAmount = useMemo(() => {
    if (pricingMode === "FLAT") return num(flatAmount);
    const weight = num(weightKg); const rate = num(unitRate);
    if (weight === null || rate === null) return null;
    return Math.round((pricingMode === "PER_KG" ? weight * rate : weight / 1000 * rate) * 100) / 100;
  }, [flatAmount, pricingMode, unitRate, weightKg]);

  const filledExpenses = expenses.filter((row) => num(row.amount));
  const expenseTotal = filledExpenses.reduce((sum, row) => sum + Number(row.amount), 0);
  const received = paid === "FULL" ? transportAmount : paid === "PARTIAL" ? num(paymentAmount) : null;
  const margin = transportAmount === null ? null : transportAmount - expenseTotal;

  const missing = [
    !clientId && "client",
    !vehicleId && "véhicule",
    !driverId && "chauffeur",
    !departure.trim() && "lieu de chargement",
    !cargo.trim() && "marchandise",
    transportAmount === null && "montant du transport",
    filledExpenses.some((row) => !row.walletId) && "caisse des dépenses",
    paid !== "NONE" && !paymentWallet && "caisse d'encaissement",
    paid === "PARTIAL" && !num(paymentAmount) && "montant reçu",
  ].filter(Boolean) as string[];

  const mutation = useMutation({
    mutationFn: () => recordExpressCourse({ data: {
      client_id: clientId,
      vehicle_id: vehicleId,
      driver_id: driverId,
      departure_location: departure.trim(),
      destination_location: destination.trim() || null,
      cargo_description: cargo.trim(),
      departed_at: new Date(departedAt).toISOString(),
      arrived_at: new Date(arrivedAt).toISOString(),
      pricing_mode: pricingMode,
      cargo_weight_kg: num(weightKg),
      unit_rate: pricingMode === "FLAT" ? null : num(unitRate),
      flat_amount: pricingMode === "FLAT" ? num(flatAmount) : null,
      end_odometer: num(endOdometer),
      expenses: filledExpenses.map((row) => ({ category: row.category, amount: Number(row.amount), wallet_id: row.walletId, description: null })),
      payment: paid !== "NONE" && received ? { amount: received, wallet_id: paymentWallet } : null,
      notes: notes.trim() || null,
    } }),
    onSuccess: (result) => {
      const wallet = paymentWallet || filledExpenses[0]?.walletId;
      if (wallet) window.localStorage.setItem(LAST_WALLET_KEY, wallet);
      void queryClient.invalidateQueries({ queryKey: ["courses"] });
      void queryClient.invalidateQueries({ queryKey: ["transport-operations"] });
      void queryClient.invalidateQueries({ queryKey: ["wallets"] });
      if (result.failedStep) {
        toast.warning(`${result.missionNumber} créée, mais l'étape « ${result.failedStep} » a échoué : ${result.error}`, { duration: 12_000 });
      } else {
        toast.success(`${result.missionNumber} enregistrée en une fois.`);
      }
      onDone(result);
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Impossible d'enregistrer la Course."),
  });

  function updateExpense(key: number, patch: Partial<ExpenseRow>) {
    setExpenses((rows) => rows.map((row) => row.key === key ? { ...row, ...patch } : row));
  }

  return <div className="space-y-5">
    {error ? <Alert variant="destructive"><AlertTitle>Enregistrement impossible</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}

    <Section title="1. Qui et quoi">
      <Field label="Client"><ClientSelect value={clientId} onValueChange={setClientId} placeholder="Client" /></Field>
      <Field label="Marchandise"><Input value={cargo} onChange={(e) => setCargo(e.target.value)} placeholder="Ex. EVA, ciment…" /></Field>
      <Field label="Véhicule"><VehicleSelect value={vehicleId} onValueChange={setVehicleId} placeholder="Véhicule" /></Field>
      <Field label="Chauffeur"><DriverSelect value={driverId} onValueChange={setDriverId} placeholder="Chauffeur" /></Field>
      <Field label="Chargement"><Input value={departure} onChange={(e) => setDeparture(e.target.value)} placeholder="Ex. Abidjan" /></Field>
      <Field label="Destination"><Input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Ex. Bouaké" /></Field>
      <Field label="Parti le"><Input type="datetime-local" value={departedAt} onChange={(e) => setDepartedAt(e.target.value)} /></Field>
      <Field label="Revenu le"><Input type="datetime-local" value={arrivedAt} onChange={(e) => setArrivedAt(e.target.value)} /></Field>
    </Section>

    <Section title="2. Combien ça rapporte">
      <Field label="Tarification">
        <Select value={pricingMode} onValueChange={(value) => setPricingMode(value as PricingMode)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{COURSE_PRICING_MODES.map((mode) => <SelectItem key={mode} value={mode}>{COURSE_PRICING_MODE_LABELS[mode]}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {pricingMode === "FLAT"
        ? <Field label="Montant du transport (FCFA)"><Input type="number" min="0" inputMode="numeric" value={flatAmount} onChange={(e) => setFlatAmount(e.target.value)} placeholder="Ex. 45000" /></Field>
        : <>
          <Field label="Poids (kg)"><Input type="number" min="0" inputMode="numeric" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} /></Field>
          <Field label={pricingMode === "PER_KG" ? "Tarif (FCFA/kg)" : "Tarif (FCFA/tonne)"}><Input type="number" min="0" inputMode="numeric" value={unitRate} onChange={(e) => setUnitRate(e.target.value)} /></Field>
        </>}
      <Field label="Le client a payé ?">
        <Select value={paid} onValueChange={(value) => setPaid(value as typeof paid)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="FULL">Oui, tout</SelectItem>
            <SelectItem value="PARTIAL">Une partie</SelectItem>
            <SelectItem value="NONE">Pas encore</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {paid === "PARTIAL" ? <Field label="Montant reçu (FCFA)"><Input type="number" min="0" inputMode="numeric" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} /></Field> : null}
      {paid !== "NONE" ? <Field label="Argent reçu dans la caisse"><WalletSelect value={paymentWallet} onValueChange={setPaymentWallet} placeholder="Caisse / wallet" /></Field> : null}
    </Section>

    <section className="space-y-3 rounded-xl border border-border/80 p-4">
      <div className="flex items-center justify-between"><h3 className="font-semibold">3. Ce que ça a coûté</h3><Button type="button" size="sm" variant="outline" onClick={() => setExpenses((rows) => [...rows, { key: Date.now(), category: "ROAD", amount: "", walletId: rows.at(-1)?.walletId ?? defaultWallet }])}><Plus className="mr-1 size-4" />Dépense</Button></div>
      {expenses.length === 0 ? <p className="text-sm text-muted-foreground">Aucune dépense.</p> : null}
      {expenses.map((row) => <div key={row.key} className="grid gap-2 sm:grid-cols-[1fr_1fr_1.3fr_auto] sm:items-end">
        <Select value={row.category} onValueChange={(value) => updateExpense(row.key, { category: value as ExpenseCategory })}>
          <SelectTrigger aria-label="Type de dépense"><SelectValue /></SelectTrigger>
          <SelectContent>{COURSE_EXPENSE_CATEGORIES.map((category) => <SelectItem key={category} value={category}>{COURSE_EXPENSE_CATEGORY_LABELS[category]}</SelectItem>)}</SelectContent>
        </Select>
        <Input aria-label="Montant" type="number" min="0" inputMode="numeric" value={row.amount} onChange={(e) => updateExpense(row.key, { amount: e.target.value })} placeholder="Montant FCFA" />
        <WalletSelect value={row.walletId} onValueChange={(value) => updateExpense(row.key, { walletId: value })} placeholder="Payé depuis…" />
        <Button type="button" size="icon" variant="ghost" aria-label="Retirer la dépense" onClick={() => setExpenses((rows) => rows.filter((item) => item.key !== row.key))}><Trash2 className="size-4" /></Button>
      </div>)}
    </section>

    <details className="rounded-xl border border-border/80 p-4">
      <summary className="cursor-pointer text-sm font-medium">Plus de détails <span className="font-normal text-muted-foreground">(facultatif)</span></summary>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {pricingMode === "FLAT" ? <Field label="Poids (kg)"><Input type="number" min="0" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} /></Field> : null}
        <Field label="Kilométrage au retour"><Input type="number" min="0" value={endOdometer} onChange={(e) => setEndOdometer(e.target.value)} /></Field>
        <div className="sm:col-span-2"><Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field></div>
      </div>
    </details>

    <div className="grid gap-2 rounded-xl bg-muted/50 p-4 text-sm sm:grid-cols-4">
      <Stat label="Transport" value={formatXOF(transportAmount)} />
      <Stat label="Dépenses" value={formatXOF(expenseTotal)} />
      <Stat label="Bénéfice" value={formatXOF(margin)} strong />
      <Stat label="Reste à encaisser" value={formatXOF(transportAmount === null ? null : transportAmount - (received ?? 0))} />
    </div>

    <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">{missing.length ? `À remplir : ${missing.join(", ")}.` : "Tout est prêt : départ, livraison, dépenses, facture et paiement seront enregistrés d'un coup."}</p>
      <Button disabled={missing.length > 0 || mutation.isPending} onClick={() => { setError(null); mutation.mutate(); }}>
        <Zap className="mr-2 size-4" />{mutation.isPending ? "Enregistrement…" : "Enregistrer la course"}
      </Button>
    </div>
  </div>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-3 rounded-xl border border-border/80 p-4"><h3 className="font-semibold">{title}</h3><div className="grid gap-4 sm:grid-cols-2">{children}</div></section>;
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-2"><span className="text-sm font-medium leading-none">{label}</span>{children}</label>;
}
function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div><p className="text-muted-foreground">{label}</p><p className={strong ? "text-base font-bold" : "font-semibold"}>{value}</p></div>;
}
