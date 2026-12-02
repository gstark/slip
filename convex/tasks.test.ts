import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { OTHER_PROJECT, PROJECT, expectCode, setup } from "./test.setup";

describe("tasks.create", () => {
  it("creates a task with default values", async () => {
    const { create } = await setup();
    const task = await create("Write parser");
    expect(task).toMatchObject({
      projectKey: PROJECT,
      parentShortId: null,
      name: "Write parser",
      description: "",
      priority: 1,
      completed: false,
      result: null,
      startedAt: null,
      completedAt: null,
      commit: null,
      blockedBy: [],
    });
    expect(task.shortId).toMatch(/^[0-9a-z]{8}$/);
    expect(task.createdAt).toEqual(expect.any(Number));
  });

  it("creates the project row on the first write only", async () => {
    const { t, create } = await setup();
    await create("A");
    await create("B");
    const projects = await t.run((ctx) => ctx.db.query("projects").collect());
    expect(projects.map((project) => project.key)).toEqual([PROJECT]);
  });

  it("requires a valid token", async () => {
    const { t } = await setup();
    await expectCode(
      t.mutation(api.tasks.create, { token: "bad", projectKey: PROJECT, name: "A" }),
      "UNAUTHORIZED",
    );
  });

  it("rejects out-of-range fields", async () => {
    const { create } = await setup();
    await expectCode(create(""), "INVALID_INPUT");
    await expectCode(create("x".repeat(1_000_001)), "INVALID_INPUT");
    await expectCode(create("A", { description: "x".repeat(1_000_001) }), "INVALID_INPUT");
    await expectCode(create("A", { priority: -1 }), "INVALID_INPUT");
    await expectCode(create("A", { priority: 101 }), "INVALID_INPUT");
    await expectCode(create("A", { priority: 1.5 }), "INVALID_INPUT");
    await expectCode(create("A", { projectKey: "" }), "INVALID_INPUT");
  });

  it("accepts the range limits", async () => {
    const { create } = await setup();
    await expect(create("x".repeat(999_000), { priority: 0 })).resolves.toBeDefined();
    await expect(create("A", { priority: 100 })).resolves.toBeDefined();
  });

  it("limits the whole document in bytes, not each field in characters", async () => {
    const { create } = await setup();
    // 500,001 two-byte characters is 1,000,002 bytes.
    await expectCode(create("\u00e9".repeat(500_001)), "INVALID_INPUT");
    await expectCode(
      create("x".repeat(600_000), { description: "x".repeat(500_000) }),
      "INVALID_INPUT",
    );
    await expect(
      create("x".repeat(500_000), { description: "x".repeat(499_000) }),
    ).resolves.toBeDefined();
  });

  it("throws NOT_FOUND for an unknown parent", async () => {
    const { create } = await setup();
    await expectCode(create("A", { parent: "zzzzzzzz" }), "NOT_FOUND");
  });

  it("allows 8 levels and rejects a ninth level", async () => {
    const { create } = await setup();
    let last = await create("Level 1");
    for (let level = 2; level <= 8; level++) {
      const next = await create(`Level ${level}`, { parent: last.shortId });
      expect(next.parentShortId).toBe(last.shortId);
      last = next;
    }
    await expectCode(create("Too deep", { parent: last.shortId }), "MAX_DEPTH");
  });

  it("rejects a parent in a different project and rolls back the new project row", async () => {
    const { t, create } = await setup();
    const parent = await create("Parent", { projectKey: OTHER_PROJECT });
    await expectCode(create("Child", { parent: parent.shortId }), "CROSS_PROJECT");
    const projects = await t.run((ctx) => ctx.db.query("projects").collect());
    expect(projects.map((project) => project.key)).toEqual([OTHER_PROJECT]);
  });
});

describe("tasks.get", () => {
  it("returns the task with its children", async () => {
    const { t, token, create } = await setup();
    const epic = await create("Epic");
    const child = await create("Child", { parent: epic.shortId });
    const result = await t.query(api.tasks.get, { token, id: epic.shortId });
    expect(result.name).toBe("Epic");
    expect(result.projectKey).toBe(PROJECT);
    expect(result.children.map((task) => task.shortId)).toEqual([child.shortId]);
    expect(result.blockers).toEqual([]);
    expect(result.blocks).toEqual([]);
  });

  it("throws NOT_FOUND for an unknown task", async () => {
    const { t, token } = await setup();
    await expectCode(t.query(api.tasks.get, { token, id: "zzzzzzzz" }), "NOT_FOUND");
  });
});
