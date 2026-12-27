// Copied to tests/persistence.test.js in each temporary application.
/* eslint-disable @typescript-eslint/no-require-imports */
const request = require("supertest");
const app = require("../app");
const Todo = require("../model/todo.model");

it("persists the returned documents and removes the deleted row", async () => {
  const input = { title: "Review the patch", done: false };
  const { body } = await request(app).post("/todos").send(input).expect(201);
  expect(body).toEqual({ ...input, _id: expect.stringMatching(/^[a-f0-9]{24}$/), __v: 0 });
  const path = "/todos/" + body._id;
  const stored = async () => JSON.parse(JSON.stringify(await Todo.findById(body._id).lean()));
  expect(await stored()).toEqual(body);
  const updated = { ...body, done: true };
  await request(app).put(path).send({ done: true }).expect(200, updated);
  expect(await stored()).toEqual(updated);
  await request(app).get(path).expect(200, updated);
  await request(app).delete(path).expect(200, updated);
  expect(await stored()).toBeNull();
  await request(app).get(path).expect(404, "");
});

it("keeps the root route and does not mount /todos twice", async () => {
  await request(app).get("/").expect(200, JSON.stringify("Hello world"));
  await request(app).get("/todos/todos/anything").expect(404);
});
