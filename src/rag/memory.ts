import { deleteNoteById, getNotesByIds, insertNote } from "../db/queries";
import type {
  Env,
  HealthMemoryMatch,
  NoteCategory,
  NoteRow,
  SaveNoteInput,
} from "../types";

export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
export const EXPECTED_EMBEDDING_DIMENSIONS = 1024;

interface BgeEmbeddingResponse {
  shape?: number[];
  data?: number[][];
}

/**
 * Generates a 1024-dimensional embedding via Cloudflare Workers AI (@cf/baai/bge-m3).
 */
export async function generateEmbedding(ai: Ai, text: string): Promise<number[]> {
  const response = (await ai.run(EMBEDDING_MODEL, {
    text: [text],
  })) as BgeEmbeddingResponse;

  const vector = response?.data?.[0];
  if (!Array.isArray(vector) || vector.length !== EXPECTED_EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Unexpected embedding vector returned by ${EMBEDDING_MODEL} (expected ${EXPECTED_EMBEDDING_DIMENSIONS} dimensions).`,
    );
  }

  return vector;
}

/**
 * Persists a qualitative health note in D1 and indexes its embedding in Vectorize.
 * Rolls back the D1 record if embedding generation or Vectorize upsert fails.
 */
export async function saveHealthNote(
  env: Pick<Env, "DB" | "VECTORIZE" | "AI">,
  input: SaveNoteInput,
): Promise<NoteRow> {
  const id = crypto.randomUUID();
  const content = input.content.trim();

  const note = await insertNote(env.DB, id, input.date, input.category, content);

  try {
    const embedding = await generateEmbedding(env.AI, content);
    await env.VECTORIZE.upsert([
      {
        id,
        values: embedding,
        metadata: {
          date: input.date,
          category: input.category,
        },
      },
    ]);
  } catch (error) {
    try {
      await deleteNoteById(env.DB, id);
    } catch {
      // Preserve the original failure when compensating rollback cannot run.
    }
    throw error;
  }

  return note;
}

/**
 * Performs semantic search over saved health notes using Vectorize + D1 hydration.
 */
export async function searchHealthMemory(
  env: Pick<Env, "DB" | "VECTORIZE" | "AI">,
  params: {
    query: string;
    top_k?: number;
    category?: NoteCategory;
  },
): Promise<HealthMemoryMatch[]> {
  const topK = Math.max(1, Math.min(20, Math.floor(params.top_k ?? 5)));
  const queryEmbedding = await generateEmbedding(env.AI, params.query.trim());

  const queryOptions: VectorizeQueryOptions = {
    topK,
    returnMetadata: "all",
  };
  if (params.category) {
    queryOptions.filter = { category: params.category };
  }

  const vectorResults = await env.VECTORIZE.query(queryEmbedding, queryOptions);
  const matches = vectorResults.matches ?? [];
  if (matches.length === 0) {
    return [];
  }

  const ids = matches.map((m) => m.id);
  const noteRows = await getNotesByIds(env.DB, ids);
  const notesById = new Map(noteRows.map((row) => [row.id, row]));

  const ranked: HealthMemoryMatch[] = [];
  for (const match of matches) {
    const note = notesById.get(match.id);
    if (!note) {
      continue;
    }
    ranked.push({
      id: note.id,
      score: Math.round(match.score * 10000) / 10000,
      date: note.date,
      category: note.category,
      content: note.content,
      created_at: note.created_at,
    });
  }

  return ranked;
}
