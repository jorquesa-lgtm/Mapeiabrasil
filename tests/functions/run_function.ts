// Runs one edge function under plain Deno for the integration checks:
//   deno run -A run_function.ts <function-name> <port>
// Supplies the EdgeRuntime global and pins the port.
const [name, port] = Deno.args;
// deno-lint-ignore no-explicit-any
(globalThis as any).EdgeRuntime = { waitUntil: (p: Promise<unknown>) => { p.catch((e) => console.error("bg task failed", e)); } };
const serve = Deno.serve.bind(Deno);
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (handler: any) => serve({ port: Number(port), hostname: "127.0.0.1", onListen: () => {} }, handler);
await import(new URL(`../../supabase/functions/${name}/index.ts`, import.meta.url).href);
