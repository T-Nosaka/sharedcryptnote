export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startDemoWiper } = await import('./app/lib/demo');
    startDemoWiper();
  }
}
