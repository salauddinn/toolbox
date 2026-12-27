// Installed only in a temporary copy in place of the Atlas connector.
/* eslint-disable @typescript-eslint/no-require-imports */
const mongoose = require("mongoose");

exports.connect = () => {
  const suite = expect.getState().testPath.endsWith("persistence.test.js") ? "storage" : "upstream";
  const ready = mongoose.connect(process.env.TODO_TEST_URI + "_" + suite, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
    serverSelectionTimeoutMS: 5000,
  });

  beforeAll(async () => {
    await ready;
    const Todo = mongoose.model("Todo");
    // The upstream integration suite reads the first row before creating its own.
    expect(await Todo.countDocuments()).toBe(0);
    await Todo.create({ title: "Seed", done: false });
  });

  afterAll(async () => {
    await mongoose.disconnect();
  });
};
