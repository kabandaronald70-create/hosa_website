export async function withTransactionOnClient(client, callback) {
  if (!client || typeof client.query !== "function") {
    throw new TypeError("A valid PostgreSQL client is required.");
  }

  if (typeof callback !== "function") {
    throw new TypeError("A transaction callback is required.");
  }

  try {
    await client.query("BEGIN");

    const result = await callback(client);

    await client.query("COMMIT");

    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* Preserve the original transaction error. */
    }

    throw error;
  }
}