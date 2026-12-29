import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Switch } from './ui/switch';
import { cn } from '../lib/utils';
import { observationId, saveObservation, type ObsCrossed } from '../lib/observations';
import { predLog } from '../lib/predLog';
import { fmtNum, fmtTime } from '../lib/format';
import { easyToSee, sizeLabel } from '../lib/planeSize';

/**
 * O que o diálogo precisa de saber da previsão. Os campos de geometria são opcionais para o
 * formulário continuar a funcionar se algum dia for aberto sem previsão completa — mas com
 * eles a observação fica com a **medida** (separação, desvio com sinal, tamanho, idade do
 * fixo), não só com o "vi/não vi".
 */
export interface ObsPrefill {
  icao24: string;
  callsign: string;
  target: 'Sol' | 'Lua';
  entry: number;
  altM: number;
  /** Instante do fixo (s, época) — a idade do fixo é calculada aqui, no momento de gravar. */
  posTime?: number;
  minSep?: number;
  dRight?: number | null;
  dUp?: number | null;
  radiusDeg?: number;
  rangeKm?: number;
  sizePct?: number;
  wingKnown?: boolean;
  /** O que a previsão dizia: cruzava o disco ou passava ao lado. */
  predicted?: 'disco' | 'lado';
}

const CROSSED: { id: Exclude<ObsCrossed, null>; label: string }[] = [
  { id: 'disco', label: 'Cruzou o disco' },
  { id: 'lado', label: 'Passou ao lado' },
];

/**
 * "Guardar a minha observação?" — formulário curto que fica SÓ no dispositivo
 * (localStorage). Sem rede e sem base de dados.
 *
 * Duas coisas que ele passou a perguntar/fazer (2026-12-29):
 *  - **cruzou o disco ou passou ao lado?** — em 29/12 três passagens foram confirmadas e só
 *    uma cruzou o disco; sem esta pergunta, as três contavam como trânsitos;
 *  - **liga-se à linha do registo de previsões** que a observação responde (mesmo avião/alvo,
 *    instante a menos de 60 s), para a mesma passagem não ser contada duas vezes.
 */
export default function ObservationDialog({ open, onOpenChange, prefill }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  prefill: ObsPrefill | null;
}) {
  const [callsign, setCallsign] = useState('');
  const [altM, setAltM] = useState('');
  const [seen, setSeen] = useState(true);
  const [crossed, setCrossed] = useState<ObsCrossed>(null);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (open && prefill) {
      setCallsign(prefill.callsign);
      setAltM(String(Math.round(prefill.altM)));
      setSeen(true);
      // Pré-selecção a partir da previsão: se dizia "passa ao lado", é isso que aparece — o
      // utilizador só corrige quando o céu lhe mostrou outra coisa.
      setCrossed(prefill.predicted ?? null);
      setNotes('');
    }
  }, [open, prefill]);

  if (!prefill) return null;

  const save = () => {
    const now = Date.now();
    const fixAgeS = prefill.posTime === undefined ? null : Math.max(0, Math.round(now / 1000 - prefill.posTime));
    const obs = {
      id: observationId(prefill.icao24, prefill.entry),
      icao24: prefill.icao24,
      callsign: callsign.trim(),
      target: prefill.target,
      entry: prefill.entry,
      observedAt: now,
      altM: Math.max(0, Math.round(Number(altM) || 0)),
      seen,
      crossed: seen ? crossed : null,
      notes: notes.trim(),
      geom: prefill.minSep === undefined
        ? null
        : {
          minSep: prefill.minSep,
          dRight: prefill.dRight ?? null,
          dUp: prefill.dUp ?? null,
          radiusDeg: prefill.radiusDeg ?? 0,
          rangeKm: prefill.rangeKm ?? 0,
          sizePct: prefill.sizePct ?? null,
          fixAgeS,
        },
      // preenchido já a seguir, a partir do casamento com o registo de previsões
      predId: null as string | null,
    };
    // Se o armazenamento estiver cheio/bloqueado, avisa em vez de rebentar o diálogo (que era
    // mais uma forma de a página "saltar" para o lado errado).
    try {
      const link = predLog.answerFromObservation(obs);
      obs.predId = link?.id ?? null;
      saveObservation(obs);
      toast.success(
        link
          ? (link.replied
            ? 'Observação guardada · previsão marcada como respondida'
            : 'Observação guardada · a previsão já tinha resposta (não foi alterada)')
          : 'Observação guardada neste dispositivo',
      );
    } catch {
      toast.error('Não foi possível guardar (armazenamento cheio ou modo privado).');
      return;
    }
    onOpenChange(false);
  };

  const hard = prefill.sizePct !== undefined && !easyToSee(prefill.sizePct);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Registar observação</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="rounded-lg border border-border bg-muted/40 p-2 text-xs leading-relaxed text-muted-foreground">
            {prefill.target === 'Sol' ? 'Disco solar' : 'Disco lunar'} · entrada às {fmtTime(prefill.entry, true)}
            {' · '}guarda só neste dispositivo
            {prefill.minSep !== undefined && (
              <div className="mt-1">
                Previsão: passa a <strong className="font-medium text-foreground">{fmtNum(prefill.minSep, 2)}° do centro</strong>
                {prefill.dUp !== null && prefill.dUp !== undefined && prefill.dRight !== null && prefill.dRight !== undefined && (
                  <> ({fmtNum(Math.abs(prefill.dUp) >= Math.abs(prefill.dRight) ? prefill.dUp : prefill.dRight, 2)}°{' '}
                    {Math.abs(prefill.dUp) >= Math.abs(prefill.dRight) ? (prefill.dUp >= 0 ? 'acima' : 'abaixo') : (prefill.dRight >= 0 ? 'à direita' : 'à esquerda')})</>
                )}
                {prefill.sizePct !== undefined && (
                  <span className={cn(hard && 'text-chart-4')}> · {sizeLabel(prefill.sizePct, !prefill.wingKnown)}</span>
                )}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="obs-voo">Voo</Label>
              <Input id="obs-voo" value={callsign} onChange={(e) => setCallsign(e.target.value)} placeholder="TAP123" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="obs-alt">Altitude (m)</Label>
              <Input id="obs-alt" type="number" value={altM} onChange={(e) => setAltM(e.target.value)} />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="obs-visto" checked={seen} onCheckedChange={setSeen} />
            <Label htmlFor="obs-visto">Vi o avião</Label>
          </div>
          {seen && (
            <div className="space-y-1.5">
              <Label>Por onde passou?</Label>
              <div className="flex flex-wrap gap-1.5">
                {CROSSED.map((c) => (
                  <Button
                    key={c.id}
                    type="button"
                    size="sm"
                    variant={crossed === c.id ? 'default' : 'outline'}
                    onClick={() => setCrossed(crossed === c.id ? null : c.id)}
                  >
                    {c.label}
                  </Button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground"
                  onClick={() => setCrossed(null)}
                >
                  Não sei
                </Button>
              </div>
              <p className="text-[11px] leading-snug text-muted-foreground">
                Só «cruzou o disco» conta como trânsito. Ao lado conta como avião bem previsto —
                mas não é um cruzamento.
              </p>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="obs-notas">Notas</Label>
            <textarea
              id="obs-notas" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
              placeholder="Ex.: viu-se bem a 600 mm, céu limpo…"
              className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button onClick={save}>Guardar</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
