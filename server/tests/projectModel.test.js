import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock("../src/config/db.js", () => db);

import { createAttachment } from "../src/models/projectModel.js";

describe("Project model - createAttachment", () => {
  const attachment = {
    id: "attachment-123",
    project_id: "project-123",
    title: "Project document",
    description: "Supporting document",
    file_path: "project-123/document.pdf",
    file_name: "document.pdf",
    uploaded_by: "user-123",
  };

  const input = {
    projectId: "project-123",
    title: "Project document",
    description: "Supporting document",
    filePath: "project-123/document.pdf",
    fileName: "document.pdf",
    uploadedBy: "user-123",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    db.query.mockResolvedValue({ rows: [attachment] });
  });

  it("uses the supplied transaction client for the INSERT", async () => {
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [attachment] }),
    };

    await expect(
      createAttachment({ ...input, client }),
    ).resolves.toEqual(attachment);

    expect(client.query).toHaveBeenCalledOnce();
    expect(client.query.mock.calls[0][0]).toContain(
      "INSERT INTO project_attachments",
    );
    expect(client.query.mock.calls[0][1]).toEqual([
      input.projectId,
      input.title,
      input.description,
      input.filePath,
      input.fileName,
      input.uploadedBy,
    ]);

    expect(db.query).not.toHaveBeenCalled();
  });

  it("uses the normal database query when no transaction client is supplied", async () => {
    await expect(
      createAttachment(input),
    ).resolves.toEqual(attachment);

    expect(db.query).toHaveBeenCalledOnce();
    expect(db.query.mock.calls[0][0]).toContain(
      "INSERT INTO project_attachments",
    );
    expect(db.query.mock.calls[0][1]).toEqual([
      input.projectId,
      input.title,
      input.description,
      input.filePath,
      input.fileName,
      input.uploadedBy,
    ]);
  });
});