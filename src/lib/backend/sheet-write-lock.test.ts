import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ updateOne: vi.fn(), deleteOne: vi.fn() }));
vi.mock("./mongo", () => ({ getCollection: async () => db }));
import { withSheetWriteLock } from "./sheet-write-lock";

describe("candidate sheet write lease", () => {
  beforeEach(() => {
    db.updateOne.mockReset().mockResolvedValue({ upsertedCount: 1 });
    db.deleteOne.mockReset().mockResolvedValue({ deletedCount: 1 });
  });

  it("rejects a concurrent save before writing anything", async () => {
    db.updateOne.mockRejectedValue({ code: 11000 });
    const write = vi.fn();
    await expect(withSheetWriteLock("sheet", write)).rejects.toThrow(/save is in progress/);
    expect(write).not.toHaveBeenCalled();
    expect(db.deleteOne).not.toHaveBeenCalled();
  });

  it("releases only its own lease even when the write fails", async () => {
    const write = vi.fn().mockRejectedValue(new Error("write failed"));
    await expect(withSheetWriteLock("sheet", write)).rejects.toThrow("write failed");
    const owner = db.updateOne.mock.calls[0]?.[1].$set.owner;
    expect(owner).toBeTruthy();
    expect(db.deleteOne).toHaveBeenCalledWith({ _id: "sheet", owner });
  });

  it("returns the write result and releases the lease", async () => {
    await expect(withSheetWriteLock("sheet", async () => "saved")).resolves.toBe("saved");
    expect(db.deleteOne).toHaveBeenCalledTimes(1);
  });
});
