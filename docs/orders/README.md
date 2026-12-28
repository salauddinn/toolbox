# Breaking the Orders ↔ Payments cycle

Creating an order returns a payment quote. That quote includes the number of pending orders, **including the order just created**. A refactor can preserve every route and still return the wrong number.

The [original Orders router](../../fixtures/controlled-example/routes/orders.js) imports Payments to request a quote. [Payments](../../fixtures/controlled-example/routes/payments.js) imports Orders to count pending IDs. Each router needs the other to finish loading. The original code works around this by exporting part of Orders before loading Payments.

## What changed

ToolBox extracted Orders inside the existing Express process. Orders already owns the pending state, so it can compute the count and pass it to Payments. The application supplies the Payments API at startup.

```mermaid
flowchart LR
  subgraph Before
    O[Orders router] -->|request quote| P[Payments router]
    P -->|read pending IDs| O
  end
  subgraph After
    A[app.js] -->|inject Payments API| S[Orders module]
    S -->|quote with pending count| Q[Payments]
    S -->|create and update| R[Orders repository]
  end
```

The key change in `routes/payments.js` removes the reverse import. This excerpt omits unrelated lines.

```diff
-const orders = require("./orders");

-function summarizeForOrder(orderId, amount) {
-  const openIds =
-    orders && typeof orders.listOpenOrderIds === "function" ? orders.listOpenOrderIds() : [];
+function summarizeForOrder(orderId, amount, openOrderCount) {
   return {
     orderId: orderId,
     amount: amount,
-    openOrderCount: openIds.length,
+    openOrderCount,
     status: "quoted",
   };
 }
```

In the downloaded `src/modules/orders/orders.service.js`, the timing matters. The service adds the order **before** counting.

```js
memory.push(order);
const pending = memory.filter(item => item.status === "pending").length;
const payment = payments
  ? payments.summarizeForOrder(order.id, order.total, pending)
  : { status: "none" };
```

## What the checks found

| Measurement | Original fixture | Downloaded application |
| --- | --- | --- |
| Reachable HTTP method and path pairs | 10 | Same 10 |
| Cycles reachable from `app.js` | 1 | 0 |
| Orders endpoints | 4 in `routes/orders.js` | 4 in `src/modules/orders/orders.routes.js` |
| Order model writes | `create` and `updateOne` in the router | Both in `orders.repository.js` |
| Shared Supertest scenarios | 6 passed | 6 passed |

[Recorded results](verification.json) · [Shared HTTP tests](../../fixtures/controlled-example/tests/routes.test.js) · [Verification harness](../../tests/case-study/orders.test.ts)

The [recorded revision](https://github.com/salauddinn/toolbox/tree/1dde30a0a749efed76b5d2323ad46069bd74da7f) used Node 24.24.0 and the deterministic generator. Twelve paths changed across four accepted stages. Cleanup removed the old Order model file and redirected the Users router’s read-only lookup to the extracted model. The tests cover order creation, lookup, cancellation, error responses, payment quotes, users, health and mocked Mongoose calls. Creating two orders produces counts of 1 and 2. Cancelling the first and creating a third brings the count back to 2.

### Two ways to fail

- **An incomplete repair.** A [static validation test](../../src/server/validation/static.test.ts) removes the proposed update to `routes/payments.js`. The validator rejects the remaining changes with `cycle_still_present` because the original cycle is still reachable from the entry point.
- **A missing response field.** The verification harness deletes `payment.amount` from a temporary copy of the extracted result. The same HTTP suite fails even though the endpoints still exist. The check requires this failure and leaves the original ZIP untouched.

## Follow the review

Run `npm run dev` and open [the local demo](http://localhost:3000/demo). Select **Orders** (plural). The evidence inspector links the circular import to `routes/orders.js` line 32. Ranking is advisory. You choose which domain to change.

[![The assessment shows ten routes, three models, one cycle and Orders selected](assessment.png)](assessment.png)

Authorize and review each stage separately. The first captures HTTP behavior. The second creates the module. ToolBox checks the graph again and schedules a third stage here because the cycle remains. Inspect the removal of `require("./orders")` in Payments before accepting. Cleanup removes the old Orders router.

[![The Payments diff removes the Orders import and the static report passes](payment-diff.png)](payment-diff.png)

Choose **Download result ZIP**. The archive contains the accepted application under `repository/` and a static report in `toolbox-validation-report.json`. Its external test status stays `not_executed`. The browser never runs repository code.

## Reproduce the comparison

From the repository root on macOS or Linux with npm, `unzip` and the Node version in [`.nvmrc`](../../.nvmrc), run:

```sh
npm ci
npm run verify:case-study
cat reports/orders.json
unzip -l reports/orders.zip
```

The command creates its own deterministic run through the download handler. It checks the package manifest, installs both apps with the fixture's lockfile, and runs one trusted test file outside both snapshots in separate processes. Generated tests do not determine the result. Compare the route lists, writes, cycle edges and test names with the recorded results. Each archive has run-specific metadata, so its SHA-256 can change.

This demonstrates the tested behavior of one controlled CommonJS fixture. It does not verify live database persistence, arbitrary AI output or third-party repositories.
