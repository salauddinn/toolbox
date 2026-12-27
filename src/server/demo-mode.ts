/** Runtime policy for a single-process, fixture-only deployment. */
export function isDemoOnly(): boolean {
  return process.env.TOOLBOX_DEMO_ONLY === "1";
}
