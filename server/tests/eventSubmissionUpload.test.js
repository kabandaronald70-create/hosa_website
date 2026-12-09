import { describe, it, expect, vi } from "vitest";
import {
  MAX_EVENT_POSTER_BYTES,
  MAX_EVENT_SUPPORTING_DOCUMENT_BYTES,
  MAX_EVENT_SUPPORTING_DOCUMENTS,
  validateEventSubmissionFileSizes,
} from "../src/middleware/upload.js";

function makeFile(size) {
  return { size };
}

function runValidation(files = {}) {
  const req = { files };
  const res = {};
  const next = vi.fn();

  validateEventSubmissionFileSizes(req, res, next);

  return next;
}

describe("Event submission upload validation", () => {
  it("defines a maximum of three supporting documents", () => {
    expect(MAX_EVENT_SUPPORTING_DOCUMENTS).toBe(3);
  });

  it("accepts three supporting documents", () => {
    const next = runValidation({
      supporting_documents: [
        makeFile(1024),
        makeFile(2048),
        makeFile(3072),
      ],
    });

    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });

  it("rejects four supporting documents", () => {
    const next = runValidation({
      supporting_documents: [
        makeFile(1024),
        makeFile(2048),
        makeFile(3072),
        makeFile(4096),
      ],
    });

    expect(next).toHaveBeenCalledOnce();
    expect(next.mock.calls[0][0]).toMatchObject({
      status: 400,
      code: "TOO_MANY_SUPPORTING_DOCUMENTS",
    });
  });

  it("keeps the poster separate from the supporting document count", () => {
    const next = runValidation({
      poster: [makeFile(1024)],
      supporting_documents: [
        makeFile(1024),
        makeFile(2048),
        makeFile(3072),
      ],
    });

    expect(next).toHaveBeenCalledWith();
  });

  it("accepts a supporting document at the 5 MB limit", () => {
    expect(MAX_EVENT_SUPPORTING_DOCUMENT_BYTES).toBe(5 * 1024 * 1024);

    const next = runValidation({
      supporting_documents: [
        makeFile(MAX_EVENT_SUPPORTING_DOCUMENT_BYTES),
      ],
    });

    expect(next).toHaveBeenCalledWith();
  });

  it("rejects a supporting document above 5 MB", () => {
    const next = runValidation({
      supporting_documents: [
        makeFile(MAX_EVENT_SUPPORTING_DOCUMENT_BYTES + 1),
      ],
    });

    expect(next.mock.calls[0][0]).toMatchObject({
      status: 413,
      code: "DOCUMENT_TOO_LARGE",
    });
  });

  it("accepts a poster at the 2 MB limit", () => {
    expect(MAX_EVENT_POSTER_BYTES).toBe(2 * 1024 * 1024);

    const next = runValidation({
      poster: [makeFile(MAX_EVENT_POSTER_BYTES)],
    });

    expect(next).toHaveBeenCalledWith();
  });

  it("rejects a poster above 2 MB", () => {
    const next = runValidation({
      poster: [makeFile(MAX_EVENT_POSTER_BYTES + 1)],
    });

    expect(next.mock.calls[0][0]).toMatchObject({
      status: 413,
      code: "POSTER_TOO_LARGE",
    });
  });
});