import Link from "next/link";
import { isDemoOnly } from "@/server/demo-mode";
import { MarketingLanding } from "./components/marketing-landing";
import { ProductShell } from "./components/shell/product-shell";

export default function HomePage() {
  return (
    <ProductShell>
      {isDemoOnly() ? (
        <section className="mx-auto max-w-2xl space-y-5 py-12">
          <span className="tb-chip tb-chip-accent">Interactive demo</span>
          <h1 className="text-3xl font-semibold tracking-tight">
            Extract Orders from an Express app
          </h1>
          <p className="leading-relaxed text-text-secondary">
            Choose Orders in the bundled example. Review the diff and checks for each of four
            stages, then download your accepted changes as a ZIP.
          </p>
          <Link href="/demo" className="tb-btn tb-btn-primary">
            Start the Orders demo
          </Link>
          <p className="text-sm text-text-quiet">
            Runs entirely on the example files. No GitHub connection or AI calls.
          </p>
        </section>
      ) : (
        <MarketingLanding />
      )}
    </ProductShell>
  );
}
