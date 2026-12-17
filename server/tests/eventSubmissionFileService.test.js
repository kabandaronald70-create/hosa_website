import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import CFB from "cfb";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  upload: vi.fn(),
  createSignedUrl: vi.fn(),
  remove: vi.fn(),
  createSignedUploadUrl: vi.fn(),
  info: vi.fn(),
  download: vi.fn(),
  fileTypeFromBuffer: vi.fn(),
  zipFromBuffer: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock("../src/config/supabase.js", () => ({
  supabase: {
    storage: {
      from: mocks.from,
    },
  },
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    supabase: {
      eventSubmissionBucket: "event-submissions",
      signedUrlTtlSeconds: 60,
    },
    csrf: {
      secret: "test-csrf-secret-that-is-at-least-32-characters-long",
    },
  },
}));

vi.mock("file-type", () => ({
  fileTypeFromBuffer: mocks.fileTypeFromBuffer,
}));

vi.mock("yauzl", () => ({
  default: {
    fromBuffer: mocks.zipFromBuffer,
  },
}));

vi.mock("../src/utils/logger.js", () => ({
  logger: {
    error: mocks.loggerError,
    warn: mocks.loggerWarn,
  },
}));

import {
  uploadEventSubmissionFile,
  createEventSubmissionSignedUrl,
  createEventSubmissionSignedUpload,
  verifyEventSubmissionSignedUpload,
  EVENT_UPLOAD_MANIFEST_TTL_SECONDS,
  removeEventSubmissionFile,
  cleanupEventSubmissionFile,
  sanitizeEventSubmissionFilename,
  MAX_EVENT_POSTER_BYTES,
  MAX_EVENT_SUPPORTING_DOCUMENT_BYTES,
} from "../src/services/eventSubmissionFileService.js";

const SUBMISSION_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";


function makeLegacyDocBuffer({
  wordIdent = 0xA5EC,
  nFib = 0x00C1,
  flags = 0,
  includeWordDocument = true,
  includeZeroTable = true,
  includeOneTable = false,
  wordDocumentSize = 512,
} = {}) {
  const container = CFB.utils.cfb_new();

  if (includeWordDocument) {
    const wordDocument = Buffer.alloc(wordDocumentSize);

    if (wordDocument.length >= 32) {
      wordDocument.writeUInt16LE(wordIdent, 0);
      wordDocument.writeUInt16LE(nFib, 2);
      wordDocument.writeUInt16LE(flags, 10);
    }

    CFB.utils.cfb_add(container, "WordDocument", wordDocument);
  }

  if (includeZeroTable) {
    CFB.utils.cfb_add(
      container,
      "0Table",
      Buffer.from("valid Word table stream"),
    );
  }

  if (includeOneTable) {
    CFB.utils.cfb_add(
      container,
      "1Table",
      Buffer.from("valid alternate Word table stream"),
    );
  }

  return CFB.write(container, { type: "buffer" });
}
function makeZipBuffer() {
  return Buffer.from([
    0x50, 0x4b, 0x03, 0x04,
    0x00, 0x00, 0x00, 0x00,
  ]);
}

function configureZipEntries(entries) {
  const defaultContentTypes = Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Override PartName="/word/document.xml" ' +
    'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>',
  );

  const defaultWordDocument = Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p/></w:body></w:document>',
  );

  const normalizedEntries = entries.map((item) => {
    const entry = typeof item === "string"
      ? { fileName: item }
      : item;

    let content = entry.content;

    if (content === undefined) {
      if (entry.fileName === "[Content_Types].xml") {
        content = defaultContentTypes;
      } else if (entry.fileName === "word/document.xml") {
        content = defaultWordDocument;
      } else {
        content = Buffer.from("ordinary file content");
      }
    }

    if (!Buffer.isBuffer(content)) {
      content = Buffer.from(content);
    }

    return {
      fileName: entry.fileName,
      content,
      generalPurposeBitFlag: entry.generalPurposeBitFlag ?? 0,
      externalFileAttributes: entry.externalFileAttributes ?? 0,
      uncompressedSize: entry.uncompressedSize ?? content.length,
    };
  });

  mocks.zipFromBuffer.mockImplementation((_buffer, _options, callback) => {
    const zipfile = new EventEmitter();
    let index = 0;

    zipfile.close = vi.fn();

    zipfile.openReadStream = vi.fn((entry, streamCallback) => {
      streamCallback(null, Readable.from([entry.content]));
    });

    zipfile.readEntry = vi.fn(() => {
      queueMicrotask(() => {
        if (index < normalizedEntries.length) {
          zipfile.emit("entry", normalizedEntries[index]);
          index += 1;
          return;
        }

        zipfile.emit("end");
      });
    });

    callback(null, zipfile);
  });
}
function uploadArguments(overrides = {}) {
  return {
    submissionId: SUBMISSION_ID,
    userId: USER_ID,
    buffer: Buffer.from("test file content"),
    originalName: "event-file",
    documentType: "poster",
    ...overrides,
  };
}

describe("Event Submission File Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.from.mockReturnValue({
      upload: mocks.upload,
      createSignedUrl: mocks.createSignedUrl,
      createSignedUploadUrl: mocks.createSignedUploadUrl,
      info: mocks.info,
      download: mocks.download,
      remove: mocks.remove,
    });

    mocks.upload.mockResolvedValue({ error: null });

    mocks.createSignedUrl.mockResolvedValue({
      data: {
        signedUrl: "https://example.com/private-event-file",
      },
      error: null,
    });

    mocks.remove.mockResolvedValue({ error: null });

    mocks.createSignedUploadUrl.mockResolvedValue({
      data: {
        signedUrl: "https://example.com/storage/upload",
        token: "signed-upload-token",
        path: `${SUBMISSION_ID}/test.upload`,
      },
      error: null,
    });

    mocks.info.mockResolvedValue({
      data: { size: 17 },
      error: null,
    });

    mocks.download.mockResolvedValue({
      data: new Blob(["test file content"], { type: "image/jpeg" }),
      error: null,
    });

    mocks.fileTypeFromBuffer.mockResolvedValue({
      mime: "image/jpeg",
      ext: "jpg",
    });

    configureZipEntries([
      "[Content_Types].xml",
      "word/document.xml",
    ]);
  });

  describe("uploadEventSubmissionFile", () => {
    it("rejects missing submission or uploading member IDs", async () => {
      await expect(
        uploadEventSubmissionFile(
          uploadArguments({ submissionId: null }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_OWNER",
      });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({ userId: null }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_OWNER",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects malformed submission and uploading member UUIDs", async () => {
      await expect(
        uploadEventSubmissionFile(
          uploadArguments({ submissionId: "../../outside" }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_OWNER",
      });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({ userId: "not-a-uuid" }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_UPLOAD_OWNER",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects empty or non-Buffer files", async () => {
      await expect(
        uploadEventSubmissionFile(
          uploadArguments({ buffer: Buffer.alloc(0) }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "EMPTY_FILE",
      });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({ buffer: "not a buffer" }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "EMPTY_FILE",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects an unsupported document category", async () => {
      await expect(
        uploadEventSubmissionFile(
          uploadArguments({ documentType: "other" }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_DOCUMENT_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("accepts JPEG, PNG and WebP posters", async () => {
      const types = [
        ["image/jpeg", "jpg"],
        ["image/png", "png"],
        ["image/webp", "webp"],
      ];

      for (const [mime, extension] of types) {
        mocks.fileTypeFromBuffer.mockResolvedValue({ mime, ext: extension });

        const buffer = Buffer.from(`valid ${mime} fixture`);

        const result = await uploadEventSubmissionFile(
          uploadArguments({
            buffer,
            originalName: `poster.${extension}`,
            documentType: "poster",
          }),
        );

        expect(result.mimeType).toBe(mime);
        expect(result.documentType).toBe("poster");
        expect(result.fileSizeBytes).toBe(buffer.length);
        expect(result.storagePath).toMatch(
          new RegExp(`^${SUBMISSION_ID}/[0-9a-f-]+\\.${extension}$`, "i"),
        );
      }

      expect(mocks.upload).toHaveBeenCalledTimes(3);
    });

    it("rejects unsupported or undetected poster types", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "image/gif",
        ext: "gif",
      });

      await expect(
        uploadEventSubmissionFile(uploadArguments()),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      await expect(
        uploadEventSubmissionFile(uploadArguments()),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("accepts a poster exactly 2 MB in size", async () => {
      const buffer = Buffer.alloc(MAX_EVENT_POSTER_BYTES);

      const result = await uploadEventSubmissionFile(
        uploadArguments({ buffer }),
      );

      expect(result.fileSizeBytes).toBe(MAX_EVENT_POSTER_BYTES);
      expect(mocks.upload).toHaveBeenCalledTimes(1);
    });

    it("rejects a poster larger than 2 MB before type detection", async () => {
      const buffer = Buffer.alloc(MAX_EVENT_POSTER_BYTES + 1);

      await expect(
        uploadEventSubmissionFile(uploadArguments({ buffer })),
      ).rejects.toMatchObject({
        status: 413,
        code: "POSTER_TOO_LARGE",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("accepts PDF supporting documents", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/pdf",
        ext: "pdf",
      });

      const result = await uploadEventSubmissionFile(
        uploadArguments({
          buffer: Buffer.from("%PDF-1.7 test document"),
          originalName: "event-details.pdf",
          documentType: "supporting_document",
        }),
      );

      expect(result.mimeType).toBe("application/pdf");
      expect(result.storagePath).toMatch(/\.pdf$/);
      expect(mocks.upload).toHaveBeenCalledTimes(1);
    });

    it("accepts a structurally valid legacy DOC file", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      const buffer = makeLegacyDocBuffer();

      const result = await uploadEventSubmissionFile(
        uploadArguments({
          buffer,
          originalName: "event-details.doc",
          documentType: "supporting_document",
        }),
      );

      expect(result.mimeType).toBe("application/msword");
      expect(result.storagePath).toMatch(/\.doc$/);
    });

    it("accepts a DOC using the alternate 1Table stream", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      const buffer = makeLegacyDocBuffer({
        flags: 1 << 9,
        includeZeroTable: false,
        includeOneTable: true,
      });

      const result = await uploadEventSubmissionFile(
        uploadArguments({
          buffer,
          originalName: "event-details.doc",
          documentType: "supporting_document",
        }),
      );

      expect(result.mimeType).toBe("application/msword");
    });

    it("rejects an arbitrary buffer containing only the OLE signature", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      const buffer = Buffer.alloc(512);
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buffer, 0);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer,
            originalName: "fake.doc",
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.upload).not.toHaveBeenCalled();
    });

    it("rejects unrelated OLE containers without a WordDocument stream", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      const container = CFB.utils.cfb_new();
      CFB.utils.cfb_add(container, "Workbook", Buffer.alloc(512));

      const buffer = CFB.write(container, { type: "buffer" });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer,
            originalName: "workbook.doc",
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });
    });

    it("rejects a WordDocument stream with an invalid FIB identifier", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      const buffer = makeLegacyDocBuffer({ wordIdent: 0x1234 });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer,
            originalName: "invalid-fib.doc",
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });
    });

    it("rejects a Word document missing its selected table stream", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      const buffer = makeLegacyDocBuffer({
        includeZeroTable: false,
        includeOneTable: false,
      });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer,
            originalName: "missing-table.doc",
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });
    });

    it("rejects a Word document whose table stream conflicts with its FIB flag", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      const buffer = makeLegacyDocBuffer({
        flags: 1 << 9,
        includeZeroTable: true,
        includeOneTable: false,
      });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer,
            originalName: "wrong-table.doc",
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });
    });

    it("rejects a WordDocument stream shorter than the FIB header", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue(undefined);

      const buffer = makeLegacyDocBuffer({ wordDocumentSize: 16 });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer,
            originalName: "short-word-stream.doc",
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });
    });


    it("rejects files without a valid supported document signature", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "text/plain",
        ext: "txt",
      });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("accepts a DOCX with both required package entries", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      const result = await uploadEventSubmissionFile(
        uploadArguments({
          buffer: makeZipBuffer(),
          originalName: "event-details.docx",
          documentType: "supporting_document",
        }),
      );

      expect(result.mimeType).toBe(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );

      expect(result.storagePath).toMatch(/\.docx$/);
      expect(mocks.zipFromBuffer).toHaveBeenCalledTimes(1);
    });

    it("rejects DOCX packages with an incorrect Word content type", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        {
          fileName: "[Content_Types].xml",
          content: Buffer.from(
            '<Types><Override PartName="/word/document.xml" ContentType="text/plain"/></Types>',
          ),
        },
        "word/document.xml",
      ]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects DOCX packages without a WordprocessingML document root", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        "[Content_Types].xml",
        {
          fileName: "word/document.xml",
          content: Buffer.from("<document><body></body></document>"),
        },
      ]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects malformed Word document XML", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        "[Content_Types].xml",
        {
          fileName: "word/document.xml",
          content: Buffer.from(
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body></w:document>',
          ),
        },
      ]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects a Word document with an incorrectly bound namespace prefix", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        "[Content_Types].xml",
        {
          fileName: "word/document.xml",
          content: Buffer.from(
            '<w:document xmlns:w="urn:incorrect-word-namespace"><w:body/></w:document>',
          ),
        },
      ]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects DOCX XML containing a DTD declaration", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        {
          fileName: "[Content_Types].xml",
          content: Buffer.from(
            '<!DOCTYPE Types><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
          ),
        },
        "word/document.xml",
      ]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects duplicate content-types package entries", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        "[Content_Types].xml",
        "[Content_Types].xml",
        "word/document.xml",
      ]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects duplicate Word document package entries", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        "[Content_Types].xml",
        "word/document.xml",
        "word/document.xml",
      ]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("accepts valid namespace-prefixed OOXML package XML", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        {
          fileName: "[Content_Types].xml",
          content: Buffer.from(
            '<ct:Types xmlns:ct="http://schemas.openxmlformats.org/package/2006/content-types"><ct:Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></ct:Types>',
          ),
        },
        {
          fileName: "word/document.xml",
          content: Buffer.from(
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>',
          ),
        },
      ]);

      const result = await uploadEventSubmissionFile(
        uploadArguments({
          buffer: makeZipBuffer(),
          documentType: "supporting_document",
        }),
      );

      expect(result.mimeType).toBe(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );

      expect(mocks.from).toHaveBeenCalledTimes(1);
    });
    it("rejects empty required DOCX package entries", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        {
          fileName: "[Content_Types].xml",
          content: Buffer.alloc(0),
        },
        "word/document.xml",
      ]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects encrypted DOCX package entries", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries([
        {
          fileName: "[Content_Types].xml",
          generalPurposeBitFlag: 0x0001,
        },
        "word/document.xml",
      ]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });
    it("rejects an arbitrary ZIP missing required Word entries", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      configureZipEntries(["notes.txt", "images/photo.png"]);

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects a malformed DOCX ZIP archive", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/zip",
        ext: "zip",
      });

      mocks.zipFromBuffer.mockImplementation((_buffer, _options, callback) => {
        callback(new Error("Invalid ZIP archive"), null);
      });

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer: makeZipBuffer(),
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "INVALID_FILE_TYPE",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("rejects a supporting document larger than 5 MB before detection", async () => {
      const buffer = Buffer.alloc(
        MAX_EVENT_SUPPORTING_DOCUMENT_BYTES + 1,
      );

      await expect(
        uploadEventSubmissionFile(
          uploadArguments({
            buffer,
            documentType: "supporting_document",
          }),
        ),
      ).rejects.toMatchObject({
        status: 413,
        code: "DOCUMENT_TOO_LARGE",
      });

      expect(mocks.fileTypeFromBuffer).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("accepts a supporting document exactly 5 MB in size", async () => {
      mocks.fileTypeFromBuffer.mockResolvedValue({
        mime: "application/pdf",
        ext: "pdf",
      });

      const buffer = Buffer.alloc(
        MAX_EVENT_SUPPORTING_DOCUMENT_BYTES,
      );

      const result = await uploadEventSubmissionFile(
        uploadArguments({
          buffer,
          documentType: "supporting_document",
        }),
      );

      expect(result.fileSizeBytes).toBe(
        MAX_EVENT_SUPPORTING_DOCUMENT_BYTES,
      );

      expect(mocks.upload).toHaveBeenCalledTimes(1);
    });

    it("uses a private bucket and safe UUID-based storage paths", async () => {
      const buffer = Buffer.from("poster fixture");

      const result = await uploadEventSubmissionFile(
        uploadArguments({
          buffer,
          originalName: "../../private\r\nposter.jpg",
        }),
      );

      expect(result.originalName).toBe("privateposter.jpg");
      expect(result.storagePath).toMatch(
        new RegExp(`^${SUBMISSION_ID}/[0-9a-f-]+\\.jpg$`, "i"),
      );

      expect(result.storagePath).not.toContain("private");
      expect(result.storagePath).not.toContain("..");

      expect(mocks.from).toHaveBeenCalledWith("event-submissions");

      expect(mocks.upload).toHaveBeenCalledWith(
        result.storagePath,
        buffer,
        {
          contentType: "image/jpeg",
          cacheControl: "0",
          upsert: false,
        },
      );
    });

    it("returns a storage error when upload fails", async () => {
      mocks.upload.mockResolvedValue({
        error: new Error("Storage unavailable"),
      });

      await expect(
        uploadEventSubmissionFile(uploadArguments()),
      ).rejects.toMatchObject({
        status: 502,
        code: "STORAGE_UPLOAD_FAILED",
      });

      expect(mocks.loggerError).toHaveBeenCalled();
    });
  });

  describe("createEventSubmissionSignedUrl", () => {
    it("generates a signed URL with the configured expiry", async () => {
      const result = await createEventSubmissionSignedUrl(
        `${SUBMISSION_ID}/poster.jpg`,
      );

      expect(result).toBe(
        "https://example.com/private-event-file",
      );

      expect(mocks.from).toHaveBeenCalledWith("event-submissions");

      expect(mocks.createSignedUrl).toHaveBeenCalledWith(
        `${SUBMISSION_ID}/poster.jpg`,
        60,
      );
    });

    it("rejects a missing storage path", async () => {
      await expect(
        createEventSubmissionSignedUrl(null),
      ).rejects.toMatchObject({
        status: 404,
        code: "EVENT_FILE_NOT_FOUND",
      });

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("handles signed URL generation failures", async () => {
      mocks.createSignedUrl.mockResolvedValue({
        data: null,
        error: new Error("Signed URL unavailable"),
      });

      await expect(
        createEventSubmissionSignedUrl(
          `${SUBMISSION_ID}/poster.jpg`,
        ),
      ).rejects.toMatchObject({
        status: 502,
        code: "SIGNED_URL_FAILED",
      });

      expect(mocks.loggerError).toHaveBeenCalled();
    });

    it("rejects a response without a signed URL", async () => {
      mocks.createSignedUrl.mockResolvedValue({
        data: {},
        error: null,
      });

      await expect(
        createEventSubmissionSignedUrl(
          `${SUBMISSION_ID}/poster.jpg`,
        ),
      ).rejects.toMatchObject({
        status: 502,
        code: "SIGNED_URL_FAILED",
      });
    });
  });

  describe("removeEventSubmissionFile", () => {
    it("removes the specified file from private storage", async () => {
      await expect(
        removeEventSubmissionFile(
          `${SUBMISSION_ID}/poster.jpg`,
        ),
      ).resolves.toBeUndefined();

      expect(mocks.from).toHaveBeenCalledWith("event-submissions");

      expect(mocks.remove).toHaveBeenCalledWith([
        `${SUBMISSION_ID}/poster.jpg`,
      ]);
    });

    it("does nothing when the storage path is missing", async () => {
      await expect(
        removeEventSubmissionFile(null),
      ).resolves.toBeUndefined();

      expect(mocks.from).not.toHaveBeenCalled();
    });

    it("reports storage deletion failures", async () => {
      mocks.remove.mockResolvedValue({
        error: new Error("Deletion failed"),
      });

      await expect(
        removeEventSubmissionFile(
          `${SUBMISSION_ID}/poster.jpg`,
        ),
      ).rejects.toMatchObject({
        status: 502,
        code: "STORAGE_DELETE_FAILED",
      });

      expect(mocks.loggerError).toHaveBeenCalled();
    });
  });

  describe("cleanupEventSubmissionFile", () => {
    it("does not throw when storage cleanup fails", async () => {
      mocks.remove.mockResolvedValue({
        error: new Error("Cleanup failed"),
      });

      await expect(
        cleanupEventSubmissionFile(
          `${SUBMISSION_ID}/poster.jpg`,
        ),
      ).resolves.toBeUndefined();

      expect(mocks.loggerWarn).toHaveBeenCalled();
    });

    it("does nothing when the storage path is missing", async () => {
      await expect(
        cleanupEventSubmissionFile(null),
      ).resolves.toBeUndefined();

      expect(mocks.from).not.toHaveBeenCalled();
    });
  });

  describe("sanitizeEventSubmissionFilename", () => {
    it("removes path traversal and control characters", () => {
      expect(
        sanitizeEventSubmissionFilename(
          "../../event\r\nposter.jpg",
          "fallback",
        ),
      ).toBe("eventposter.jpg");
    });

    it("uses the fallback for an empty filename", () => {
      expect(
        sanitizeEventSubmissionFilename("  ", "event-document"),
      ).toBe("event-document");
    });
  });

describe("Direct Event Submission Uploads", () => {
  const uploadArguments = {
    submissionId: SUBMISSION_ID,
    userId: USER_ID,
    originalName: "event-poster.jpg",
    documentType: "poster",
    fileSizeBytes: 17,
  };

  async function createManifest(overrides = {}) {
    const result = await createEventSubmissionSignedUpload({
      ...uploadArguments,
      ...overrides,
    });

    return result;
  }

  it("creates a signed upload URL and authenticated manifest", async () => {
    const result = await createManifest();

    expect(result.signedUrl).toBe("https://example.com/storage/upload");
    expect(result.manifest).toEqual(expect.any(String));
    expect(result.storagePath).toMatch(
      new RegExp(`^${SUBMISSION_ID}/[0-9a-f-]+\\.upload$`),
    );
    expect(result.expiresIn).toBe(EVENT_UPLOAD_MANIFEST_TTL_SECONDS);

    expect(mocks.createSignedUploadUrl).toHaveBeenCalledWith(
      result.storagePath,
      { upsert: false },
    );
  });

  it("rejects invalid submission and member IDs", async () => {
    await expect(
      createManifest({ submissionId: "invalid" }),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_UPLOAD_OWNER",
    });

    await expect(
      createManifest({ userId: "invalid" }),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_UPLOAD_OWNER",
    });
  });

  it("rejects unsupported document categories", async () => {
    await expect(
      createManifest({ documentType: "executable" }),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_DOCUMENT_TYPE",
    });
  });

  it("rejects invalid file sizes", async () => {
    await expect(
      createManifest({ fileSizeBytes: 0 }),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_SIZE",
    });

    await expect(
      createManifest({ fileSizeBytes: 1.5 }),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_SIZE",
    });
  });

  it("enforces the poster size limit before requesting a signed URL", async () => {
    await expect(
      createManifest({
        fileSizeBytes: MAX_EVENT_POSTER_BYTES + 1,
      }),
    ).rejects.toMatchObject({
      status: 413,
      code: "POSTER_TOO_LARGE",
    });

    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("enforces the supporting document size limit", async () => {
    await expect(
      createManifest({
        documentType: "supporting_document",
        fileSizeBytes: MAX_EVENT_SUPPORTING_DOCUMENT_BYTES + 1,
      }),
    ).rejects.toMatchObject({
      status: 413,
      code: "DOCUMENT_TOO_LARGE",
    });
  });

  it("handles Supabase signed-upload failures", async () => {
    mocks.createSignedUploadUrl.mockResolvedValue({
      data: null,
      error: new Error("Storage unavailable"),
    });

    await expect(
      createManifest(),
    ).rejects.toMatchObject({
      status: 502,
      code: "SIGNED_UPLOAD_FAILED",
    });
  });

  it("rejects a signed-upload response without a token", async () => {
    mocks.createSignedUploadUrl.mockResolvedValue({
      data: {
        signedUrl: "https://example.com/storage/upload",
      },
      error: null,
    });

    await expect(
      createManifest(),
    ).rejects.toMatchObject({
      status: 502,
      code: "SIGNED_UPLOAD_FAILED",
    });
  });

  it("verifies an uploaded JPEG poster", async () => {
    const upload = await createManifest();

    const result = await verifyEventSubmissionSignedUpload({
      manifest: upload.manifest,
      submissionId: SUBMISSION_ID,
      userId: USER_ID,
    });

    expect(result).toMatchObject({
      storagePath: upload.storagePath,
      originalName: "event-poster.jpg",
      mimeType: "image/jpeg",
      fileSizeBytes: 17,
      documentType: "poster",
    });

    expect(mocks.info).toHaveBeenCalledWith(upload.storagePath);
    expect(mocks.download).toHaveBeenCalledWith(upload.storagePath);
  });

  it("rejects a tampered manifest", async () => {
    const upload = await createManifest();

    const tamperedManifest = `${upload.manifest.slice(0, -1)}x`;

    await expect(
      verifyEventSubmissionSignedUpload({
        manifest: tamperedManifest,
        submissionId: SUBMISSION_ID,
        userId: USER_ID,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_UPLOAD_MANIFEST",
    });

    expect(mocks.info).not.toHaveBeenCalled();
  });

  it("rejects a manifest belonging to another member", async () => {
    const upload = await createManifest();

    await expect(
      verifyEventSubmissionSignedUpload({
        manifest: upload.manifest,
        submissionId: SUBMISSION_ID,
        userId: "33333333-3333-4333-8333-333333333333",
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: "UPLOAD_MANIFEST_FORBIDDEN",
    });

    expect(mocks.info).not.toHaveBeenCalled();
  });

  it("rejects a manifest belonging to another submission", async () => {
    const upload = await createManifest();

    await expect(
      verifyEventSubmissionSignedUpload({
        manifest: upload.manifest,
        submissionId: "33333333-3333-4333-8333-333333333333",
        userId: USER_ID,
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: "UPLOAD_MANIFEST_FORBIDDEN",
    });
  });

  it("rejects expired manifests", async () => {
    const upload = await createManifest();

    vi.useFakeTimers();

    try {
      vi.setSystemTime(
        Date.now() +
        (EVENT_UPLOAD_MANIFEST_TTL_SECONDS + 5) * 1000,
      );

      await expect(
        verifyEventSubmissionSignedUpload({
          manifest: upload.manifest,
          submissionId: SUBMISSION_ID,
          userId: USER_ID,
        }),
      ).rejects.toMatchObject({
        status: 410,
        code: "UPLOAD_MANIFEST_EXPIRED",
      });

      expect(mocks.info).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects uploads that do not exist in storage", async () => {
    const upload = await createManifest();

    mocks.info.mockResolvedValue({
      data: null,
      error: new Error("Object not found"),
    });

    await expect(
      verifyEventSubmissionSignedUpload({
        manifest: upload.manifest,
        submissionId: SUBMISSION_ID,
        userId: USER_ID,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "UPLOADED_FILE_NOT_FOUND",
    });

    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("rejects storage objects whose actual size differs from the manifest", async () => {
    const upload = await createManifest();

    mocks.info.mockResolvedValue({
      data: { size: 18 },
      error: null,
    });

    await expect(
      verifyEventSubmissionSignedUpload({
        manifest: upload.manifest,
        submissionId: SUBMISSION_ID,
        userId: USER_ID,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "UPLOADED_FILE_SIZE_MISMATCH",
    });

    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("rejects downloaded content whose size differs from storage metadata", async () => {
    const upload = await createManifest();

    mocks.download.mockResolvedValue({
      data: new Blob(["different file content"]),
      error: null,
    });

    await expect(
      verifyEventSubmissionSignedUpload({
        manifest: upload.manifest,
        submissionId: SUBMISSION_ID,
        userId: USER_ID,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "UPLOADED_FILE_SIZE_MISMATCH",
    });
  });

  it("rejects uploaded files with invalid content", async () => {
    const upload = await createManifest();

    mocks.fileTypeFromBuffer.mockResolvedValue(null);

    await expect(
      verifyEventSubmissionSignedUpload({
        manifest: upload.manifest,
        submissionId: SUBMISSION_ID,
        userId: USER_ID,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_TYPE",
    });
  });

  it("handles storage metadata lookup failures", async () => {
    const upload = await createManifest();

    mocks.info.mockRejectedValue(new Error("Storage unavailable"));

    await expect(
      verifyEventSubmissionSignedUpload({
        manifest: upload.manifest,
        submissionId: SUBMISSION_ID,
        userId: USER_ID,
      }),
    ).rejects.toMatchObject({
      status: 502,
      code: "UPLOAD_VERIFICATION_FAILED",
    });
  });

  it("handles storage download failures", async () => {
    const upload = await createManifest();

    mocks.download.mockResolvedValue({
      data: null,
      error: new Error("Download failed"),
    });

    await expect(
      verifyEventSubmissionSignedUpload({
        manifest: upload.manifest,
        submissionId: SUBMISSION_ID,
        userId: USER_ID,
      }),
    ).rejects.toMatchObject({
      status: 502,
      code: "UPLOAD_VERIFICATION_FAILED",
    });
  });
});
});
