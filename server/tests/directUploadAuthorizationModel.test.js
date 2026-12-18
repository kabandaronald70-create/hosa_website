import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => ({
  query: db.query,
}));

import {
  consumeDirectUploadAuthorization,
  bindAndConsumeDirectUploadAuthorization,
  getDirectUploadAuthorization,
} from "../src/models/directUploadAuthorizationModel.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const NONCE = "22222222-2222-4222-8222-222222222222";
const RESOURCE_ID = "33333333-3333-4333-8333-333333333333";

function createClient() {
  return {
    query: vi.fn(),
  };
}

function consumeArguments(overrides = {}) {
  return {
    nonce: NONCE,
    userId: USER_ID,
    featureKey: "avatar",
    bucketId: "avatars",
    storagePath: "member/avatar.jpg",
    ...overrides,
  };
}

describe("Direct upload authorization model", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    db.query.mockResolvedValue({ rows: [] });
  });

  describe("consumeDirectUploadAuthorization", () => {
    it("requires a database transaction client", async () => {
      await expect(
        consumeDirectUploadAuthorization(
          null,
          consumeArguments(),
        ),
      ).rejects.toThrow(
        "A database transaction client is required.",
      );

      expect(db.query).not.toHaveBeenCalled();
    });

    it("rejects a client without a query method", async () => {
      await expect(
        consumeDirectUploadAuthorization(
          {},
          consumeArguments(),
        ),
      ).rejects.toThrow(
        "A database transaction client is required.",
      );
    });

    it.each([
      ["nonce", undefined, "Upload nonce"],
      ["userId", undefined, "User ID"],
      ["featureKey", undefined, "Feature key"],
      ["bucketId", undefined, "Bucket ID"],
      ["storagePath", undefined, "Storage path"],
    ])(
      "requires %s",
      async (field, value, expectedMessage) => {
        const client = createClient();

        await expect(
          consumeDirectUploadAuthorization(
            client,
            consumeArguments({ [field]: value }),
          ),
        ).rejects.toThrow(`${expectedMessage} is required.`);

        expect(client.query).not.toHaveBeenCalled();
      },
    );

    it("atomically consumes an authorization using the transaction client", async () => {
      const client = createClient();

      client.query.mockResolvedValueOnce({
        rows: [{ nonce: NONCE }],
      });

      await expect(
        consumeDirectUploadAuthorization(
          client,
          consumeArguments(),
        ),
      ).resolves.toBe(true);

      expect(client.query).toHaveBeenCalledOnce();

      expect(client.query.mock.calls[0][0]).toContain(
        "UPDATE public.upload_authorizations",
      );

      expect(client.query.mock.calls[0][0]).toContain(
        "consumed_at IS NULL",
      );

      expect(client.query.mock.calls[0][0]).toContain(
        "expires_at > now()",
      );

      expect(client.query.mock.calls[0][1]).toEqual([
        NONCE,
        USER_ID,
        "avatar",
        "avatars",
        "member/avatar.jpg",
        null,
        null,
      ]);

      expect(db.query).not.toHaveBeenCalled();
    });

    it("matches resource fields exactly, including NULL values", async () => {
      const client = createClient();

      client.query.mockResolvedValueOnce({
        rows: [{ nonce: NONCE }],
      });

      await consumeDirectUploadAuthorization(
        client,
        consumeArguments(),
      );

      const sql = client.query.mock.calls[0][0];

      expect(sql).toContain(
        "resource_type IS NOT DISTINCT FROM $6::text",
      );

      expect(sql).toContain(
        "resource_id IS NOT DISTINCT FROM $7::uuid",
      );

      expect(client.query.mock.calls[0][1].slice(5)).toEqual([
        null,
        null,
      ]);
    });

    it("passes non-null resource identifiers to the atomic update", async () => {
      const client = createClient();

      client.query.mockResolvedValueOnce({
        rows: [{ nonce: NONCE }],
      });

      await consumeDirectUploadAuthorization(
        client,
        consumeArguments({
          featureKey: "business_logo",
          bucketId: "business-logos",
          resourceType: "business",
          resourceId: RESOURCE_ID,
          storagePath: "member/logo.jpg",
        }),
      );

      expect(client.query.mock.calls[0][1]).toEqual([
        NONCE,
        USER_ID,
        "business_logo",
        "business-logos",
        "member/logo.jpg",
        "business",
        RESOURCE_ID,
      ]);
    });

    it("returns false when the authorization was not consumed", async () => {
      const client = createClient();

      client.query.mockResolvedValueOnce({
        rows: [],
      });

      await expect(
        consumeDirectUploadAuthorization(
          client,
          consumeArguments(),
        ),
      ).resolves.toBe(false);
    });

    it("does not consume an authorization more than once", async () => {
      const client = createClient();

      client.query
        .mockResolvedValueOnce({
          rows: [{ nonce: NONCE }],
        })
        .mockResolvedValueOnce({
          rows: [],
        });

      await expect(
        consumeDirectUploadAuthorization(
          client,
          consumeArguments(),
        ),
      ).resolves.toBe(true);

      await expect(
        consumeDirectUploadAuthorization(
          client,
          consumeArguments(),
        ),
      ).resolves.toBe(false);

      expect(client.query).toHaveBeenCalledTimes(2);
    });
  });

  describe("bindAndConsumeDirectUploadAuthorization", () => {
    function bindArguments(overrides = {}) {
      return {
        nonce: NONCE,
        userId: USER_ID,
        featureKey: "project_image",
        bucketId: "project-files",
        storagePath: "12345678-1234-4234-8234-123456789abc.jpg",
        resourceType: "project",
        resourceId: RESOURCE_ID,
        ...overrides,
      };
    }

    it("requires a database transaction client", async () => {
      await expect(
        bindAndConsumeDirectUploadAuthorization(
          null,
          bindArguments(),
        ),
      ).rejects.toThrow(
        "A database transaction client is required.",
      );

      expect(db.query).not.toHaveBeenCalled();
    });

    it.each([
      ["nonce", undefined, "Upload nonce"],
      ["userId", undefined, "User ID"],
      ["featureKey", undefined, "Feature key"],
      ["bucketId", undefined, "Bucket ID"],
      ["storagePath", undefined, "Storage path"],
      ["resourceType", undefined, "Resource type"],
      ["resourceId", undefined, "Resource ID"],
    ])(
      "requires %s",
      async (field, value, expectedMessage) => {
        const client = createClient();

        await expect(
          bindAndConsumeDirectUploadAuthorization(
            client,
            bindArguments({ [field]: value }),
          ),
        ).rejects.toThrow(`${expectedMessage} is required.`);

        expect(client.query).not.toHaveBeenCalled();
      },
    );

    it("atomically binds and consumes an unbound authorization", async () => {
      const client = createClient();

      client.query.mockResolvedValueOnce({
        rows: [{ nonce: NONCE }],
      });

      await expect(
        bindAndConsumeDirectUploadAuthorization(
          client,
          bindArguments(),
        ),
      ).resolves.toBe(true);

      expect(client.query).toHaveBeenCalledOnce();

      const sql = client.query.mock.calls[0][0];

      expect(sql).toContain(
        "UPDATE public.upload_authorizations",
      );

      expect(sql).toContain(
        "SET resource_id = $7::uuid",
      );

      expect(sql).toContain(
        "resource_type = $6::text",
      );

      expect(sql).toContain(
        "resource_id IS NULL",
      );

      expect(sql).toContain(
        "consumed_at IS NULL",
      );

      expect(sql).toContain(
        "expires_at > now()",
      );

      expect(client.query.mock.calls[0][1]).toEqual([
        NONCE,
        USER_ID,
        "project_image",
        "project-files",
        "12345678-1234-4234-8234-123456789abc.jpg",
        "project",
        RESOURCE_ID,
      ]);

      expect(db.query).not.toHaveBeenCalled();
    });

    it("does not bind an authorization with an existing resource ID", async () => {
      const client = createClient();

      client.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        bindAndConsumeDirectUploadAuthorization(
          client,
          bindArguments(),
        ),
      ).resolves.toBe(false);

      expect(client.query.mock.calls[0][0]).toContain(
        "resource_id IS NULL",
      );
    });

    it("does not bind an authorization with a different resource type", async () => {
      const client = createClient();

      client.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        bindAndConsumeDirectUploadAuthorization(
          client,
          bindArguments({ resourceType: "regional_report" }),
        ),
      ).resolves.toBe(false);

      expect(client.query.mock.calls[0][1][5]).toBe(
        "regional_report",
      );
    });

    it("returns false when the authorization is expired or already consumed", async () => {
      const client = createClient();

      client.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        bindAndConsumeDirectUploadAuthorization(
          client,
          bindArguments(),
        ),
      ).resolves.toBe(false);

      const sql = client.query.mock.calls[0][0];

      expect(sql).toContain("expires_at > now()");
      expect(sql).toContain("consumed_at IS NULL");
    });

    it("cannot bind and consume the same authorization twice", async () => {
      const client = createClient();

      client.query
        .mockResolvedValueOnce({
          rows: [{ nonce: NONCE }],
        })
        .mockResolvedValueOnce({
          rows: [],
        });

      await expect(
        bindAndConsumeDirectUploadAuthorization(
          client,
          bindArguments(),
        ),
      ).resolves.toBe(true);

      await expect(
        bindAndConsumeDirectUploadAuthorization(
          client,
          bindArguments(),
        ),
      ).resolves.toBe(false);

      expect(client.query).toHaveBeenCalledTimes(2);
    });
  });

  describe("getDirectUploadAuthorization", () => {
    it("retrieves an authorization for its owner", async () => {
      const record = {
        nonce: NONCE,
        user_id: USER_ID,
        feature_key: "avatar",
        bucket_id: "avatars",
      };

      db.query.mockResolvedValueOnce({
        rows: [record],
      });

      await expect(
        getDirectUploadAuthorization(NONCE, USER_ID),
      ).resolves.toEqual(record);

      expect(db.query).toHaveBeenCalledOnce();

      expect(db.query.mock.calls[0][0]).toContain(
        "FROM public.upload_authorizations",
      );

      expect(db.query.mock.calls[0][0]).toContain(
        "WHERE nonce = $1",
      );

      expect(db.query.mock.calls[0][1]).toEqual([
        NONCE,
        USER_ID,
      ]);
    });

    it("returns null when the authorization does not exist", async () => {
      db.query.mockResolvedValueOnce({
        rows: [],
      });

      await expect(
        getDirectUploadAuthorization(NONCE, USER_ID),
      ).resolves.toBeNull();
    });

    it("requires an upload nonce", async () => {
      await expect(
        getDirectUploadAuthorization("", USER_ID),
      ).rejects.toThrow("Upload nonce is required.");

      expect(db.query).not.toHaveBeenCalled();
    });

    it("requires an owner ID", async () => {
      await expect(
        getDirectUploadAuthorization(NONCE, null),
      ).rejects.toThrow("User ID is required.");

      expect(db.query).not.toHaveBeenCalled();
    });
  });
});
