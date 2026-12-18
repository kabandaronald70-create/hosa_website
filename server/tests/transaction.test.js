import { describe, expect, it, vi } from "vitest";
import { withTransactionOnClient } from "../src/config/transaction.js";

describe("withTransactionOnClient", () => {
  it("commits after a successful callback", async () => {
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
    };

    const callback = vi.fn().mockResolvedValue("completed");

    const result = await withTransactionOnClient(client, callback);

    expect(result).toBe("completed");
    expect(client.query.mock.calls).toEqual([
      ["BEGIN"],
      ["COMMIT"],
    ]);
    expect(callback).toHaveBeenCalledWith(client);
  });

  it("rolls back when the callback fails", async () => {
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
    };

    const failure = new Error("Candidate processing failed");
    const callback = vi.fn().mockRejectedValue(failure);

    await expect(
      withTransactionOnClient(client, callback),
    ).rejects.toBe(failure);

    expect(client.query.mock.calls).toEqual([
      ["BEGIN"],
      ["ROLLBACK"],
    ]);
  });

  it("attempts rollback when commit fails", async () => {
    const commitFailure = new Error("Commit failed");

    const client = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(commitFailure)
        .mockResolvedValueOnce({ rows: [] }),
    };

    await expect(
      withTransactionOnClient(client, async () => "completed"),
    ).rejects.toBe(commitFailure);

    expect(client.query.mock.calls).toEqual([
      ["BEGIN"],
      ["COMMIT"],
      ["ROLLBACK"],
    ]);
  });

  it("preserves the original error when rollback also fails", async () => {
    const originalFailure = new Error("Candidate processing failed");

    const client = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(originalFailure)
        .mockRejectedValueOnce(new Error("Rollback failed")),
    };

    await expect(
      withTransactionOnClient(
        client,
        async () => {
          throw originalFailure;
        },
      ),
    ).rejects.toBe(originalFailure);

    expect(client.query.mock.calls).toEqual([
      ["BEGIN"],
      ["ROLLBACK"],
    ]);
  });
});