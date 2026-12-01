export default function Offline() {
  return (
    <main className="min-h-dvh grid place-items-center p-6 text-center">
      <div>
        <h1 className="text-lg font-semibold">You&apos;re offline</h1>
        <p className="mt-2 text-sm text-muted">Pi Calendar needs a connection to load your events.</p>
      </div>
    </main>
  );
}
