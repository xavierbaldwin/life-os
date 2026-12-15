'use client';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import TopBar from './TopBar';
import MapView, { type MapPlace } from './MapView';
import { LABEL_META, api, fmtNum } from './ui';

interface Status {
  appUrl: string; tz: string;
  whoop: { connected: boolean; configured: boolean; lastSync: { at: string; cycles: number; sleeps: number; recoveries: number; workouts: number } | null; redirectUri: string; webhookUrl: string };
  overland: { last: { at: string; points: number; latest: string; battery: number | null } | null; endpoint: string; setupUrl: string };
  mcpUrl: string;
  counts: { points: number; firstPoint: string | null; food: number; usuals: number };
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

export default function SettingsView() {
  const sp = useSearchParams();
  const [st, setSt] = useState<Status | null>(null);
  const [places, setPlaces] = useState<MapPlace[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [pick, setPick] = useState<{ lat: number; lon: number } | null>(null);
  const [form, setForm] = useState({ name: '', kind: 'home', radius: '120' });
  const [since, setSince] = useState('');

  const load = useCallback(async () => {
    const [s, p] = await Promise.all([api<Status>('/api/data/status'), api<MapPlace[]>('/api/data/places')]);
    setSt(s); setPlaces(p);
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
      setMsg({ ok: true, text: `Imported ${fmtNum(r.inserted)} new points${r.from ? ` from ${r.from.slice(0, 10)} to ${r.to!.slice(0, 10)}` : ''}${r.skipped ? ` (skipped ${fmtNum(r.skipped)} older points)` : ''}.${r.placesCreated.length ? ` Auto-tagged ${r.placesCreated.join(' & ')} from Google's labels; check them below.` : ''}` });
      load();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(''); }
  };

  const savePlace = async () => {
    if (!pick || !form.name.trim()) return;
    const p = await api<MapPlace[]>('/api/data/places', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: form.name, kind: form.kind, lat: pick.lat, lon: pick.lon, radius_m: Number(form.radius) }) });
    setPlaces(p); setPick(null); setForm({ name: '', kind: 'other', radius: '120' });
  };
  const delPlace = async (id: number) => {
    if (!confirm('Remove this place? Past days will be relabelled.')) return;
    setPlaces(await api<MapPlace[]>(`/api/data/places?id=${id}`, { method: 'DELETE' }));
  };
  const here = () => navigator.geolocation?.getCurrentPosition(
    (p) => setPick({ lat: p.coords.latitude, lon: p.coords.longitude }),
    () => setMsg({ ok: false, text: 'Location permission denied.' }), { enableHighAccuracy: true },
  );

  return (
    <>
      <TopBar right={<form method="post" action="/api/logout"><button className="btn btn-ghost">Sign out</button></form>} />
      <main className="shell">
        <div className="page-head"><h1 className="page-title">Settings</h1>{st && <span className="page-sub">{fmtNum(st.counts.points)} GPS points · {fmtNum(st.counts.food)} food entries · {st.tz}</span>}</div>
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

              <Step n={3} title="Claude connector" ok={st.counts.food > 0} okText={`${st.counts.food} entries logged`}>
                <div className="muted">In Claude: Customize → Connectors → Add custom connector. Name it “Life OS” and paste:</div>
                <Copy value={st.mcpUrl} secret />
                <div className="faint" style={{ fontSize: 12.5 }}>Then just say “had a chicken burrito bowl and a Coke”, or “log my usual breakfast”. It can also answer “how did I sleep this week vs my calories?”.</div>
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
            </div>

            <section className="card">
              <div className="card-head"><h2 className="card-title">Places</h2><span className="card-meta">Click the map to drop a pin, then name it</span></div>
              <div className="grid grid-main">
                <MapView className="map map-sm" places={places} pick={pick ? { ...pick, radius: Number(form.radius) || 120 } : null}
                  onMapClick={(lat, lon) => setPick({ lat, lon })} fitKey={String(places.length)} />
                <div className="grid" style={{ gap: 10, alignContent: 'start' }}>
                  <div className="field-row">
                    <input className="input" placeholder="Name (e.g. Home, PGMH site, Gym)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} style={{ flex: '2 1 160px' }} />
                    <select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                      <option value="home">Home</option><option value="work">Work</option><option value="other">Other</option>
                    </select>
                  </div>
                  <div className="field-row" style={{ alignItems: 'center' }}>
                    <label className="muted" style={{ flex: 'none' }}>Radius</label>
                    <input className="input" type="range" min={40} max={600} step={10} value={form.radius} onChange={(e) => setForm({ ...form, radius: e.target.value })} />
                    <span className="tnum muted" style={{ flex: '0 0 50px' }}>{form.radius} m</span>
                  </div>
                  <div className="field-row">
                    <button className="btn" onClick={here} style={{ flex: 'none' }}>Use my location</button>
                    <button className="btn btn-primary" onClick={savePlace} disabled={!pick || !form.name.trim()} style={{ flex: 'none' }}>Save place</button>
                  </div>
                  {pick && <div className="faint tnum">{pick.lat.toFixed(5)}, {pick.lon.toFixed(5)}</div>}
                  <table className="table" style={{ marginTop: 6 }}>
                    <tbody>
                      {places.length === 0 && <tr><td className="faint">No places yet. Tag Home and Work to get time-at-work and time-at-home.</td></tr>}
                      {places.map((p) => (
                        <tr key={p.id}>
                          <td><span className="dot" style={{ background: p.kind === 'home' ? LABEL_META.home.color : p.kind === 'work' ? LABEL_META.work.color : LABEL_META.elsewhere.color, marginRight: 8 }} />{p.name}<div className="faint" style={{ fontSize: 12 }}>{p.kind} · {Math.round(p.radius_m)} m</div></td>
                          <td className="num"><button className="btn btn-ghost btn-danger" onClick={() => delPlace(p.id)}>Remove</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>
    </>
  );
}
