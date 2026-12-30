/**
 * Next.js calls register() once per server instance, before that instance
 * serves any request.
 *
 * It installs the temporary access bridge (src/lib/accessStatus.ts), so that
 * from the first request on, every core API call refuses suspended or
 * disabled callers until the Go access guard is deployed. Remove this file
 * together with the bridge.
 */
export async function register() {
  // pg and the rest of the rule are Node-only. NEXT_RUNTIME is a build-time
  // constant, so the Edge bundle drops this branch.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installCoreAccessBridge } = await import("./src/lib/accessStatus");
    installCoreAccessBridge();
  }
}
