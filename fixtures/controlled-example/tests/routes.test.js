const request = require("supertest");

describe("controlled example routes", () => {
  let app;
  beforeEach(() => {
    // The routers keep their own counters and arrays at module scope.
    jest.resetModules();
    app = require("../app").createApp();
  });

  function createOrder(total, openOrderCount) {
    return request(app)
      .post("/orders")
      .send({ userId: "u1", total })
      .expect(201)
      .then(({ body }) => {
        const id = body.order.id;
        expect(body).toEqual({
          order: { id: expect.stringMatching(/^ord_\d+$/), userId: "u1", total, status: "pending" },
          payment: { orderId: id, amount: total, openOrderCount, status: "quoted" },
        });
        return body.order;
      });
  }

  it("preserves payment summaries and pending counts across cancellation", async () => {
    const first = await createOrder(42.5, 1);
    const second = await createOrder(10, 2);
    expect(first.id).not.toBe(second.id);
    const path = "/orders/" + first.id;
    await request(app).get(path).expect(200, { order: first });
    const cancelled = { ...first, status: "cancelled" };
    await request(app)
      .post(path + "/cancel")
      .expect(200, { order: cancelled });
    await request(app).get(path).expect(200, { order: cancelled });
    await request(app)
      .get("/orders")
      .expect(200, { orders: [cancelled, second] });
    await createOrder(20, 2);
  });

  it("rejects invalid orders without changing state", async () => {
    for (const body of [{ total: 10 }, { userId: "u1", total: "10" }]) {
      await request(app).post("/orders").send(body).expect(400, { error: "invalid_order" });
    }
    await request(app).get("/orders").expect(200, { orders: [] });
  });

  it("returns the original missing-order error for lookup and cancellation", async () => {
    const missing = { error: "order_not_found" };
    await request(app).get("/orders/missing").expect(404, missing);
    await request(app).post("/orders/missing/cancel").expect(404, missing);
  });

  it("uses the Order model for connected reads and writes (mocked)", async () => {
    const mongoose = require("mongoose");
    const Order = mongoose.models.Order;
    expect(Order.collection.name).toBe("orders");
    const records = [{ userId: "stored", total: 12, status: "paid" }];
    mongoose.connection.readyState = 1;
    const find = jest.spyOn(Order, "find").mockResolvedValue(records);
    const create = jest.spyOn(Order, "create").mockResolvedValue({});
    const update = jest.spyOn(Order, "updateOne").mockResolvedValue({});
    const order = await createOrder(10, 1);
    expect(create.mock.calls).toEqual([[{ userId: "u1", total: 10, status: "pending" }]]);
    await request(app).get("/orders").expect(200, { orders: records });
    expect(find.mock.calls).toEqual([[{}]]);
    await request(app)
      .post("/orders/" + order.id + "/cancel")
      .expect(200, { order: { ...order, status: "cancelled" } });
    expect(update.mock.calls).toEqual([[{ _id: order.id }, { status: "cancelled" }]]);
  });

  it("preserves health, users and the order hint", async () => {
    await request(app).get("/health").expect(200, { status: "ok" });
    const input = { email: "a@example.com", name: "Ada" };
    const user = { id: "usr_1", ...input };
    await request(app).post("/users").send(input).expect(201, { user });
    await request(app)
      .get("/users")
      .expect(200, { users: [user] });
    await request(app)
      .get("/users/" + user.id + "/orders-hint")
      .expect(200, { userId: user.id, orderCount: 0 });
  });

  it("preserves payment validation, creation and listing", async () => {
    await request(app).post("/payments").send({}).expect(400, { error: "invalid_payment" });
    const order = await createOrder(10, 1);
    const input = { orderId: order.id, amount: 10 };
    const payment = { id: "pay_1", ...input, status: "authorized", method: "card" };
    await request(app).post("/payments").send(input).expect(201, { payment });
    await request(app)
      .get("/payments")
      .expect(200, { payments: [payment] });
  });
});
