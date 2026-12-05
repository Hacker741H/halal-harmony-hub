import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Sprout, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { ClientSelect, EmployeeSelect, FarmSelect, WalletSelect } from "@/components/selects/entity-selects";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatNumber, formatXOF } from "@/lib/format";
import {
  getHarvestExpressDefaults,
  recordExpressHarvest,
  type ExpressHarvestResult,
} from "@/lib/harvest-express.functions";
import { cn } from "@/lib/utils";

type SaleMode = "PAID" | "PARTIAL" | "UNPAID" | "NOT_SOLD";
type ExpenseRow = { key: number; category: string; amount: string; walletId: string };

const SALE_MODES: Array<{ value: SaleMode; label: string; hint: string }> = [
  { value: "PAID", label: "Vendu et payé", hint: "L'argent est dans la caisse" },
  { value: "PARTIAL", label: "Payé en partie", hint: "Une avance a été reçue" },
  { value: "UNPAID", label: "Pas encore payé", hint: "Le client doit l'argent" },
  { value: "NOT_SOLD", label: "Pas encore vendu", hint: "Vendre plus tard" },
];
const EXPENSE_CHIPS = ["Main-d'œuvre", "Transport", "Sacs", "Carburant", "Nourriture", "Autre"];
const LAST_FARM_KEY = "harvest-express:last-farm";
const LAST_WALLET_KEY = "harvest-express:last-wallet";

function remembered(key: string) {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(key) ?? "";
}
function num(value: string) {
  const trimmed = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}
function today() {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

export type ExistingHarvestForSale = {
  id: string;
  farmId: string;
  produit: string;
  remainingKg: number;
};

/**
 * Une récolte en un seul écran : poids, prix, client, payé ou pas, caisse,
 * dépenses. Tout le circuit (récolte, vente, facture, paiement, dépenses) est
 * enregistré d'un clic. Avec `existingHarvest`, sert à vendre une récolte
 * déjà enregistrée.
 */
export function HarvestExpressForm({
  farmId: fixedFarmId,
  existingHarvest,
  onDone,
}: {
  farmId?: string;
  existingHarvest?: ExistingHarvestForSale;
  onDone: (result: ExpressHarvestResult) => void;
}) {
  const selling = Boolean(existingHarvest);
  const [farmId, setFarmId] = useState(() => existingHarvest?.farmId ?? fixedFarmId ?? remembered(LAST_FARM_KEY));
  const [produit, setProduit] = useState(existingHarvest?.produit ?? "");
  const [date, setDate] = useState(today);
  const [weight, setWeight] = useState("");
  const [saleMode, setSaleMode] = useState<SaleMode>("PAID");
  const [clientId, setClientId] = useState("");
  const [price, setPrice] = useState("");
  const [soldQty, setSoldQty] = useState(existingHarvest ? String(existingHarvest.remainingKg) : "");
  const [soldQtyTouched, setSoldQtyTouched] = useState(Boolean(existingHarvest));
  const [paidAmount, setPaidAmount] = useState("");
  const [defaultWallet] = useState(() => remembered(LAST_WALLET_KEY));
  const [walletId, setWalletId] = useState(defaultWallet);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [responsableId, setResponsableId] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Pré-remplissage avec ce qui a été saisi la dernière fois pour cette ferme.
  const { data: defaults } = useQuery({
    queryKey: ["harvest-express-defaults", farmId],
    queryFn: () => getHarvestExpressDefaults({ data: farmId }),
    enabled: Boolean(farmId),
    staleTime: 60_000,
  });
  useEffect(() => {
    if (!defaults) return;
    if (defaults.produit) setProduit((current) => current || defaults.produit || "");
    if (defaults.lastPricePerKg) setPrice((current) => current || String(defaults.lastPricePerKg));
    if (defaults.lastClientId) setClientId((current) => current || defaults.lastClientId || "");
    if (defaults.responsableEmployeeId) setResponsableId((current) => current || defaults.responsableEmployeeId || "");
  }, [defaults]);

  const weightKg = selling ? existingHarvest!.remainingKg : num(weight);
  const sold = saleMode !== "NOT_SOLD";
  const quantity = sold ? (soldQtyTouched ? num(soldQty) : weightKg) : null;
  const pricePerKg = num(price);
  const saleTotal = quantity !== null && pricePerKg !== null ? Math.round(quantity * pricePerKg * 100) / 100 : null;
  const received = saleMode === "PAID" ? saleTotal : saleMode === "PARTIAL" ? num(paidAmount) : null;
  const filledExpenses = expenses.filter((row) => num(row.amount));
  const expenseTotal = filledExpenses.reduce((sum, row) => sum + (num(row.amount) ?? 0), 0);

  const missing = useMemo(() => [
    !farmId && "ferme",
    !produit.trim() && "produit",
    !selling && !(weightKg && weightKg > 0) && "poids récolté",
    sold && !clientId && "client",
    sold && !(pricePerKg && pricePerKg > 0) && "prix au kilo",
    sold && !(quantity && quantity > 0) && "quantité vendue",
    sold && quantity !== null && weightKg !== null && quantity > weightKg + 0.001 && "quantité vendue ≤ poids",
    (saleMode === "PAID" || saleMode === "PARTIAL") && !walletId && "caisse qui reçoit l'argent",
    saleMode === "PARTIAL" && !(received && received > 0) && "montant reçu",
    saleMode === "PARTIAL" && received !== null && saleTotal !== null && received > saleTotal && "montant reçu ≤ total",
    filledExpenses.some((row) => !row.walletId) && "caisse des dépenses",
    filledExpenses.some((row) => !row.category.trim()) && "nature de la dépense",
    date > today() && "date (pas dans le futur)",
  ].filter(Boolean) as string[], [farmId, produit, selling, weightKg, sold, clientId, pricePerKg, quantity, saleMode, walletId, received, saleTotal, filledExpenses, date]);

  const mutation = useMutation({
    mutationFn: () => recordExpressHarvest({ data: {
      harvest_id: existingHarvest?.id ?? null,
      farm_id: farmId,
      produit: produit.trim(),
      date,
      weight_kg: selling ? null : weightKg,
      responsable_employee_id: responsableId || null,
      sale: sold && quantity && pricePerKg ? {
        client_id: clientId,
        quantity_kg: quantity,
        price_per_kg: pricePerKg,
        payment: received && received > 0 && walletId ? { amount: received, wallet_id: walletId } : null,
      } : null,
      expenses: filledExpenses.map((row) => ({ category: row.category.trim(), amount: num(row.amount)!, wallet_id: row.walletId })),
      notes: notes.trim() || null,
    } }),
    onSuccess: (result) => {
      window.localStorage.setItem(LAST_FARM_KEY, farmId);
      const wallet = walletId || filledExpenses[0]?.walletId;
      if (wallet) window.localStorage.setItem(LAST_WALLET_KEY, wallet);
      if (result.failedStep) {
        toast.warning(`Récolte enregistrée, mais l'étape « ${result.failedStep} » a échoué : ${result.error}`, { duration: 15_000 });
      } else if (selling) {
        toast.success(`Vente ${result.saleNumber ?? ""} enregistrée.`);
      } else {
        toast.success(sold ? `Récolte et vente ${result.saleNumber ?? ""} enregistrées.` : "Récolte enregistrée. Elle reste à vendre.");
      }
      onDone(result);
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Impossible d'enregistrer la récolte."),
  });

  function updateExpense(key: number, patch: Partial<ExpenseRow>) {
    setExpenses((rows) => rows.map((row) => row.key === key ? { ...row, ...patch } : row));
  }
  function addExpense(category = "") {
    setExpenses((rows) => [...rows, { key: Date.now() + rows.length, category, amount: "", walletId: rows.at(-1)?.walletId || walletId || defaultWallet }]);
  }

  const submitLabel = selling
    ? `Enregistrer la vente${saleTotal ? ` — ${formatXOF(saleTotal)}` : ""}`
    : `Enregistrer la récolte${weightKg ? ` — ${formatNumber(weightKg)} kg` : ""}`;

  return <form
    className="space-y-5"
    onSubmit={(event) => {
      event.preventDefault();
      if (missing.length === 0 && !mutation.isPending) { setError(null); mutation.mutate(); }
    }}
  >
    {error ? <Alert variant="destructive"><AlertTitle>Enregistrement impossible</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}

    <Section title={selling ? "Récolte" : "1. La récolte"}>
      {selling ? (
        <div className="sm:col-span-2 flex items-center gap-3 rounded-lg bg-muted/50 p-3 text-sm">
          <Sprout className="size-5 text-primary" aria-hidden="true" />
          <span><strong>{existingHarvest!.produit}</strong> — {formatNumber(existingHarvest!.remainingKg)} kg restant à vendre</span>
        </div>
      ) : <>
        {!fixedFarmId ? <Field label="Ferme"><FarmSelect value={farmId} onValueChange={setFarmId} placeholder="Choisir la ferme" /></Field> : null}
        <Field label="Produit"><Input value={produit} onChange={(e) => setProduit(e.target.value)} placeholder="Ex. Hévéa" /></Field>
        <Field label="Poids récolté (kg)">
          <Input autoFocus type="text" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="Ex. 400" className="text-lg font-semibold" />
        </Field>
      </>}
      <Field label={selling ? "Date de la vente" : "Date"}><Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
    </Section>

    <section className="space-y-3 rounded-xl border border-border/80 p-4">
      <h3 className="font-semibold">{selling ? "Vente" : "2. La vente"}</h3>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" role="radiogroup" aria-label="Vente">
        {SALE_MODES.filter((mode) => !selling || mode.value !== "NOT_SOLD").map((mode) => (
          <button
            key={mode.value}
            type="button"
            role="radio"
            aria-checked={saleMode === mode.value}
            onClick={() => setSaleMode(mode.value)}
            className={cn(
              "rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              saleMode === mode.value ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            <span className="block text-sm font-semibold">{mode.label}</span>
            <span className="block text-xs opacity-75">{mode.hint}</span>
          </button>
        ))}
      </div>
      {sold ? <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Client"><ClientSelect value={clientId} onValueChange={setClientId} placeholder="Choisir le client" /></Field>
        <Field label="Prix au kilo (FCFA)"><Input type="text" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex. 480" /></Field>
        <Field label="Quantité vendue (kg)">
          <Input
            type="text"
            inputMode="decimal"
            value={soldQtyTouched ? soldQty : weightKg !== null ? String(weightKg) : ""}
            onChange={(e) => { setSoldQtyTouched(true); setSoldQty(e.target.value); }}
            placeholder="Tout le poids"
          />
        </Field>
        {saleMode === "PARTIAL" ? <Field label="Montant reçu (FCFA)"><Input type="text" inputMode="decimal" value={paidAmount} onChange={(e) => setPaidAmount(e.target.value)} /></Field> : null}
        {saleMode === "PAID" || saleMode === "PARTIAL"
          ? <Field label="Argent reçu dans la caisse"><WalletSelect value={walletId} onValueChange={setWalletId} placeholder="Caisse / wallet" /></Field>
          : null}
      </div> : <p className="text-sm text-muted-foreground">La récolte sera marquée « à vendre ». Vous pourrez la vendre plus tard depuis sa fiche, en un clic.</p>}
    </section>

    <section className="space-y-3 rounded-xl border border-border/80 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{selling ? "Dépenses" : "3. Les dépenses"} <span className="text-sm font-normal text-muted-foreground">(facultatif)</span></h3>
        <Button type="button" size="sm" variant="outline" onClick={() => addExpense()}><Plus className="mr-1 size-4" />Dépense</Button>
      </div>
      {expenses.length === 0 ? (
        <div className="flex flex-wrap gap-2">
          {EXPENSE_CHIPS.map((chip) => (
            <button key={chip} type="button" onClick={() => addExpense(chip === "Autre" ? "" : chip)} className="rounded-full border px-3 py-1 text-sm transition-colors hover:bg-muted">
              + {chip}
            </button>
          ))}
        </div>
      ) : null}
      {expenses.map((row) => <div key={row.key} className="grid gap-2 sm:grid-cols-[1fr_1fr_1.3fr_auto] sm:items-end">
        <Input aria-label="Nature de la dépense" value={row.category} onChange={(e) => updateExpense(row.key, { category: e.target.value })} placeholder="Ex. Main-d'œuvre" list="harvest-expense-categories" />
        <Input aria-label="Montant" type="text" inputMode="decimal" value={row.amount} onChange={(e) => updateExpense(row.key, { amount: e.target.value })} placeholder="Montant FCFA" />
        <WalletSelect value={row.walletId} onValueChange={(value) => updateExpense(row.key, { walletId: value })} placeholder="Payé depuis…" />
        <Button type="button" size="icon" variant="ghost" aria-label="Retirer la dépense" onClick={() => setExpenses((rows) => rows.filter((item) => item.key !== row.key))}><Trash2 className="size-4" /></Button>
      </div>)}
      <datalist id="harvest-expense-categories">{EXPENSE_CHIPS.filter((chip) => chip !== "Autre").map((chip) => <option key={chip} value={chip} />)}</datalist>
    </section>

    {!selling ? <details className="rounded-xl border border-border/80 p-4">
      <summary className="cursor-pointer text-sm font-medium">Plus de détails <span className="font-normal text-muted-foreground">(facultatif)</span></summary>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Responsable de la récolte"><EmployeeSelect value={responsableId} onValueChange={setResponsableId} placeholder="Le même que la dernière fois" /></Field>
        <div className="sm:col-span-2"><Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field></div>
      </div>
    </details> : null}

    <div className="grid gap-2 rounded-xl bg-muted/50 p-4 text-sm sm:grid-cols-4">
      <Stat label="Vente" value={sold ? formatXOF(saleTotal) : "—"} />
      <Stat label="Dépenses" value={formatXOF(expenseTotal)} />
      <Stat label="Bénéfice" value={sold && saleTotal !== null ? formatXOF(saleTotal - expenseTotal) : "—"} strong />
      <Stat label="Reste à encaisser" value={sold && saleTotal !== null ? formatXOF(Math.max(0, saleTotal - (received ?? 0))) : "—"} />
    </div>

    <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">
        {missing.length ? `À remplir : ${missing.join(", ")}.` : "Tout est prêt : récolte, vente, facture, paiement et dépenses seront enregistrés d'un coup."}
      </p>
      <Button type="submit" size="lg" disabled={missing.length > 0 || mutation.isPending}>
        <Sprout className="mr-2 size-4" />{mutation.isPending ? "Enregistrement…" : submitLabel}
      </Button>
    </div>
  </form>;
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
