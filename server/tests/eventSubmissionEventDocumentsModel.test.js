import { beforeEach, describe, expect, it, vi } from "vitest";

const db = {
  query: vi.fn(),
};

vi.doMock("../src/config/db.js", () => db);

const {
  listPublishedEventSupportingDocuments,
  getPublishedEventSupportingDocument,
} = await import("../src/models/eventModel.js");

describe("Published event supporting documents model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.query.mockResolvedValue({ rows: [] });
  });

  it("lists only supporting-document metadata for a published event", async () => {
    const documents = [{
      id: "document-1",
      original_filename: "event-program.pdf",
      mime_type: "application/pdf",
      file_size_bytes: 1024,
      created_at: new Date("2026-11-30T10:00:00Z"),
    }];

    db.query.mockResolvedValue({ rows: documents });

    await expect(
      listPublishedEventSupportingDocuments("annual-reunion"),
    ).resolves.toEqual(documents);

    const [sql, params] = db.query.mock.calls[0];

    expect(params).toEqual(["annual-reunion"]);
    expect(sql).toContain("e.status = 'published'");
    expect(sql).toContain("d.document_type = 'supporting_document'");
    expect(sql).toContain("s.approved_event_id = e.id");
    expect(sql).not.toContain("d.storage_path");
  });

  it("returns an empty list when a published event has no supporting documents", async () => {
    await expect(
      listPublishedEventSupportingDocuments("annual-reunion"),
    ).resolves.toEqual([]);
  });

  it("retrieves a document only through its published event relationship", async () => {
    const document = {
      id: "document-1",
      original_filename: "event-program.pdf",
      storage_path: "submission-1/private-file.pdf",
      mime_type: "application/pdf",
      file_size_bytes: 1024,
      event_id: "event-1",
      event_slug: "annual-reunion",
    };

    db.query.mockResolvedValue({ rows: [document] });

    await expect(
      getPublishedEventSupportingDocument("annual-reunion", "document-1"),
    ).resolves.toEqual(document);

    const [sql, params] = db.query.mock.calls[0];

    expect(params).toEqual(["annual-reunion", "document-1"]);
    expect(sql).toContain("e.status = 'published'");
    expect(sql).toContain("d.id = $2");
    expect(sql).toContain("d.document_type = 'supporting_document'");
    expect(sql).toContain("s.approved_event_id = e.id");
  });

  it("returns null when the document does not belong to that published event", async () => {
    await expect(
      getPublishedEventSupportingDocument("different-event", "document-1"),
    ).resolves.toBeNull();
  });
});
