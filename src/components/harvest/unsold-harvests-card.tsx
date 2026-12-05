import { useQuery } from "@tanstack/react-query";
import { HandCoins } from "lucide-react";
import { useState } from "react";

import { HarvestExpressForm, type ExistingHarvestForSale } from "@/components/harvest/harvest-express-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatNumber } from "@/lib/format";
import { getUnsoldHarvests } from "@/lib/harvest-express.functions";

/** Les récoltes encore à vendre, avec un bouton « Vendre » qui fait tout d'un coup. */
export function UnsoldHarvestsCard({ farmId }: { farmId?: string }) {
  const [selling, setSelling] = useState<ExistingHarvestForSale | null>(null);
  const { data = [] } = useQuery({ queryKey: ["unsold-harvests"], queryFn: () => getUnsoldHarvests() });
  const rows = farmId ? data.filter((harvest) => harvest.farmId === farmId) : data;
  if (rows.length === 0) return null;

  return (
    <Card variant="section" className="border-warning/40">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <HandCoins className="size-5 text-warning" aria-hidden="true" />
          Récoltes à vendre ({rows.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.map((harvest) => (
          <div key={harvest.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
            <div className="min-w-0">
              <p className="font-medium">{harvest.produit} — {formatNumber(harvest.remainingKg)} kg</p>
              <p className="text-sm text-muted-foreground">
                {[!farmId ? harvest.farmName : null, harvest.date ? new Date(`${harvest.date}T00:00:00`).toLocaleDateString("fr-FR") : null].filter(Boolean).join(" · ")}
              </p>
            </div>
            <Button size="sm" onClick={() => setSelling({ id: harvest.id, farmId: harvest.farmId, produit: harvest.produit, remainingKg: harvest.remainingKg })}>
              Vendre
            </Button>
          </div>
        ))}
      </CardContent>
      <Dialog open={selling !== null} onOpenChange={(open) => { if (!open) setSelling(null); }}>
        <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
          <DialogHeader><DialogTitle>Vendre cette récolte</DialogTitle></DialogHeader>
          {selling ? <HarvestExpressForm existingHarvest={selling} onDone={() => setSelling(null)} /> : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
