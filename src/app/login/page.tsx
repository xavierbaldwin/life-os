export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const sp = await searchParams;
  return (
    <main className="login">
      <form className="card" method="post" action="/api/login">
        <div className="brand" style={{ marginBottom: 18, fontSize: 18 }}><span className="brand-dot" />Life OS</div>
        <input type="hidden" name="next" value={sp.next || '/'} />
        <label className="lbl" htmlFor="pw">Password</label>
        <input id="pw" className="input" type="password" name="password" autoFocus autoComplete="current-password" required />
        {sp.error && <div className="notice err" style={{ marginTop: 10 }}>Wrong password.</div>}
        <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 14 }}>Sign in</button>
      </form>
    </main>
  );
}
