import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Switch } from './ui/switch';
import { observationId, saveObservation } from '../lib/observations';
import { fmtTime } from '../lib/format';

export interface ObsPrefill {
  icao24: string;
  callsign: string;
  target: 'Sol' | 'Lua';
  entry: number;
  altM: number;
}

/**
 * "Guardar a minha observação?" — formulário curto que fica SÓ no dispositivo
 * (localStorage). Sem rede e sem base de dados.
 */
export default function ObservationDialog({ open, onOpenChange, prefill }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  prefill: ObsPrefill | null;
}) {
  const [callsign, setCallsign] = useState('');
  const [altM, setAltM] = useState('');
  const [seen, setSeen] = useState(true);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (open && prefill) {
      setCallsign(prefill.callsign);
      setAltM(String(Math.round(prefill.altM)));
      setSeen(true);
      setNotes('');
    }
  }, [open, prefill]);

  if (!prefill) return null;

  const save = () => {
    const draft = {
      id: observationId(prefill.icao24, prefill.entry),
      icao24: prefill.icao24,
      callsign: callsign.trim(),
      target: prefill.target,
      entry: prefill.entry,
      observedAt: Date.now(),
      altM: Math.max(0, Math.round(Number(altM) || 0)),
      seen,
      notes: notes.trim(),
    };
    // Se o armazenamento estiver cheio/bloqueado, avisa em vez de rebentar o diálogo (que era
    // mais uma forma de a página "saltar" para o lado errado).
    try {
      saveObservation(draft);
    } catch {
      toast.error('Não foi possível guardar (armazenamento cheio ou modo privado).');
      return;
    }
    toast.success('Observação guardada neste dispositivo');
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Registar observação</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="rounded-lg border border-border bg-muted/40 p-2 text-xs text-muted-foreground">
            {prefill.target === 'Sol' ? 'Disco solar' : 'Disco lunar'} · entrada às {fmtTime(prefill.entry, true)}
            {' · '}guarda só neste dispositivo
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
            <Label htmlFor="obs-visto">Viste o cruzamento?</Label>
          </div>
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
