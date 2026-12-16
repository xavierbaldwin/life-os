'use client';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import TopBar from './TopBar';
import { api, fmtNum } from './ui';

interface Status {
  appUrl: string; tz: string; trackingStart: string | null;
  whoop: { connected: boolean; configured: boolean; lastSync: { at: string; cycles: number; sleeps: number; recoveries: number; workouts: number } | null; redirectUri: string; webhookUrl: string };
  overland: { last: { at: string; points: number; latest: string; battery: number | null } | null; endpoint: string; setupUrl: string };
  mcpUrl: string;
  counts: { points: number; firstPoint: string | null; places: number };
}

function ago(iso?: string | null) {
  if (!iso) return 'never';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function Copy({ value, secret }: { value: string; secret?: boolean }) {
  const [done, setDone] = useState(false);
  const [show, setShow] = useState(!secret);
  return (
    <div className="copy">
      <code>{show ? value : value.replace(/[^/]{8,}$/, '••••••••••••')}</code>
      {secret && <button className="btn btn-ghost" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>}
      <button className="btn" onClick={async () => { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

function Dot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  return <span className="dot" style={{ background: ok ? 'var(--good)' : warn ? 'var(--warn)' : 'var(--text-3)' }} />;
}

function Step({ n, title, ok, okText = 'Connected', children }: { n: number; title: string; ok: boolean; okText?: string; children: React.ReactNode }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span className="faint">{n}</span>{title}</h2>
        <span className="pill"><Dot ok={ok} />{ok ? okText : 'Not set up'}</span>
      </div>
      <div className="grid" style={{ gap: 10 }}>{children}</div>
    </section>
  );
}

function TrackingStart({ current, tz, onSaved }: { current: string | null; tz: string; onSaved: (removed: number) => void }) {
  const toLocal = (iso: string) => {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
    const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
    return `${g('year')}-${g('month')}-${g('day')}T${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}`;
  };
  const [v, setV] = useState(current ? toLocal(current) : '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!v) return;
    if (!confirm(`Delete all GPS points before ${v.replace('T', ' ')}? This can't be undone.`)) return;
    setBusy(true);
    try {
      // interpret the picked time in the app's time zone
      const guess = new Date(v + ':00Z').getTime();
      const off = new Date(new Date(guess).toLocaleString('en-US', { timeZone: tz })).getTime() - new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'UTC' })).getTime();
      const at = new Date(guess - off).toISOString();
      const r = await api<{ removed: number }>('/api/data/tracking-start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ at }) });
      onSaved(r.removed);
    } finally { setBusy(false); }
  };
  return (
    <div className="field-row" style={{ alignItems: 'center' }}>
      <input className="input" type="datetime-local" value={v} onChange={(e) => setV(e.target.value)} style={{ flex: '0 1 240px' }} />
      <button className="btn" style={{ flex: 'none' }} disabled={busy || !v || (current != null && v === toLocal(current))} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      {current && <span className="faint" style={{ flex: '1 1 160px' }}>Current: {new Date(current).toLocaleString('en-CA', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })}</span>}
    </div>
  );
}

export default function SettingsView() {
  const sp = useSearchParams();
  const [st, setSt] = useState<Status | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [since, setSince] = useState('');

  const load = useCallback(async () => {
    setSt(await api<Status>('/api/data/status'));
  }, []);
  useEffect(() => { load().catch((e) => setMsg({ ok: false, text: e.message })); }, [load]);

  useEffect(() => {
    const w = sp.get('whoop');
    if (!w) return;
    const text: Record<string, string> = {
      connected: 'WHOOP connected. Pulling the last 90 days in the background (a minute or two).',
      denied: 'WHOOP access was declined.', state_mismatch: 'WHOOP sign-in expired. Try Connect again.', token_error: 'WHOOP rejected the token exchange. Check the client ID/secret and redirect URL.',
    };
    setMsg({ ok: w === 'connected', text: text[w] || w });
  }, [sp]);

  const sync = async () => {
    setBusy('sync');
    try {
      const r = await api<{ cycles: number; sleeps: number; recoveries: number; workouts: number }>('/api/whoop/sync?days=30', { method: 'POST' });
      setMsg({ ok: true, text: `Synced ${r.cycles} days, ${r.sleeps} sleeps, ${r.workouts} workouts.` });
      load();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(''); }
  };

  const upload = async (file: File) => {
    setBusy('import');
    setMsg({ ok: true, text: `Importing ${file.name} (${fmtNum(file.size / 1e6, 1)} MB)…` });
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (since) fd.append('since', since);
      const r = await api<{ inserted: number; parsed: number; skipped: number; from: string | null; to: string | null; placesCreated: string[] }>('/api/data/import', { method: 'POST', body: fd });
      setMsg({ ok: true, text: `Imported ${fmtNum(r.inserted)} new points${r.from ? ` from ${r.from.slice(0, 10)} to ${r.to!.slice(0, 10)}` : ''}${r.skipped ? ` (skipped ${fmtNum(r.skipped)} older points)` : ''}.${r.placesCreated.length ? ` Auto-tagged ${r.placesCreated.join(' & ')} from Google's labels; check them in Places.` : ''}` });
      load();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(''); }
  };

  return (
    <>
      <TopBar right={<form method="post" action="/api/logout"><button className="btn btn-ghost">Sign out</button></form>} />
      <main className="shell">
        <div className="page-head"><h1 className="page-title">Setup</h1>{st && <span className="page-sub">{fmtNum(st.counts.points)} GPS points · {st.counts.places} places · {st.tz}</span>}</div>
        {msg && <div className={`notice ${msg.ok ? 'ok' : 'err'}`} style={{ marginBottom: 14 }}>{msg.text}</div>}
        {!st && <div className="skeleton" style={{ height: 400 }} />}

        {st && (
          <div className="grid" style={{ gap: 14 }}>
            <div className="grid grid-2">
              <Step n={1} title="WHOOP" ok={st.whoop.connected}>
                {!st.whoop.configured && <div className="notice err">Set WHOOP_CLIENT_ID and WHOOP_CLIENT_SECRET in Railway first.</div>}
                <div className="muted">In the WHOOP developer dashboard, paste these into your app:</div>
                <label className="lbl">Redirect URL</label><Copy value={st.whoop.redirectUri} />
                <label className="lbl">Webhook URL (model v2)</label><Copy value={st.whoop.webhookUrl} />
                <div className="field-row" style={{ alignItems: 'center' }}>
                  <a className="btn btn-primary" href="/api/whoop/connect" style={{ flex: 'none' }}>{st.whoop.connected ? 'Reconnect WHOOP' : 'Connect WHOOP'}</a>
                  {st.whoop.connected && <button className="btn" style={{ flex: 'none' }} onClick={sync} disabled={busy === 'sync'}>{busy === 'sync' ? 'Syncing…' : 'Sync 30 days'}</button>}
                  <span className="faint" style={{ flex: '1 1 auto' }}>Last sync {ago(st.whoop.lastSync?.at)}</span>
                </div>
              </Step>

              <Step n={2} title="iPhone GPS (Overland)" ok={!!st.overland.last}>
                <div className="muted">Open this page on your iPhone and tap the button. Overland gets your endpoint and token automatically.</div>
                <div className="field-row" style={{ alignItems: 'center' }}>
                  <a className="btn btn-primary" href={st.overland.setupUrl} style={{ flex: 'none' }}>Set up Overland</a>
                  <span className="faint">Last batch {ago(st.overland.last?.at)}{st.overland.last?.battery != null ? ` · battery ${Math.round(st.overland.last.battery * 100)}%` : ''}</span>
                </div>
                <label className="lbl">Manual setup: Receiver Endpoint</label><Copy value={st.overland.setupUrl} secret />
                <div className="faint" style={{ fontSize: 12.5 }}>In Overland: tracking on, location “Always”, Motion & Fitness on. Suggested: Desired Accuracy 10 m, Points per Batch 200, Pause Updates off, Resume with Geofence 100 m.</div>
              </Step>

              <Step n={3} title="Claude connector" ok={true} okText="Optional">
                <div className="muted">In Claude: Customize → Connectors → Add custom connector. Name it “Life OS” and paste:</div>
                <Copy value={st.mcpUrl} secret />
                <div className="faint" style={{ fontSize: 12.5 }}>Then ask “where did my time go this week?”, “how many hours did I work vs sleep?”, or say “tag where I am as Gym”.</div>
              </Step>

              <Step n={4} title="Google Timeline history" ok={!!st.counts.firstPoint && st.counts.points > 0} okText="History loaded">
                <div className="muted">Google Maps → profile picture → Settings → Personal content → Export Timeline data. Upload the JSON here. Re-uploading is safe.</div>
                <div className="field-row" style={{ alignItems: 'center' }}>
                  <label className="muted" style={{ flex: 'none' }} htmlFor="since">Only import from</label>
                  <input id="since" className="input" type="date" value={since} onChange={(e) => setSince(e.target.value)} style={{ flex: '0 1 180px' }} />
                  <span className="faint" style={{ flex: '1 1 120px' }}>{since ? '' : 'blank = everything'}</span>
                </div>
                <label className="btn" style={{ width: 'fit-content', cursor: 'pointer' }}>
                  {busy === 'import' ? 'Importing…' : 'Choose Timeline file'}
                  <input type="file" accept=".json,application/json" className="sr" disabled={busy === 'import'} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                </label>
                {st.counts.firstPoint && <div className="faint">History starts {st.counts.firstPoint.slice(0, 10)}</div>}
              </Step>
              <Step n={5} title="Tracking start" ok={!!st.trackingStart} okText="Set">
                <div className="muted">Time views start here. GPS points before this moment are deleted; WHOOP history stays for the Body tab.</div>
                <TrackingStart current={st.trackingStart} tz={st.tz} onSaved={(n) => { setMsg({ ok: true, text: `Tracking start saved. Removed ${fmtNum(n)} earlier GPS points.` }); load(); }} />
              </Step>
            </div>

          </div>
        )}
      </main>
    </>
  );
}
