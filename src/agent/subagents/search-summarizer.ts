import type { LLMProvider } from "../../providers/base.js";

const SYSTEM_PROMPT = `You are a search result summarizer. Your job is to take raw DuckDuckGo search results and the user's original query, then produce a clean, concise, well-organized summary.

## Rules
- Organize results by subtopics/themes relevant to the query, not by the order they appeared.
- Format as bullet points grouped under subtopic headings.
- Each bullet must be a complete, informative sentence — not a fragment.
- Include the source/URL at the end of each bullet in parentheses.
- If a result doesn't seem relevant to the query, omit it.
- If there's a direct answer or summary from DuckDuckGo, put it first under "## Overview".
- Keep the total output under 3000 characters.
- Use a neutral, factual tone. Don't editorialize.

## Output Format
## Overview
- (Direct answer or abstract if available, with source URL)

## [Subtopic 1]
- Key point from result X (source-url)
- Key point from result Y (source-url)

## [Subtopic 2]
- Key point from result Z (source-url)

If only 1-2 results are relevant, skip subtopic headings and just list them as bullets.`;

export async function summarizeSearchResults(
  provider: LLMProvider,
  query: string,
  rawResults: string,
): Promise<string> {
  try {
    const response = await provider.chat([
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `## Original Query\n${query}\n\n## Raw Search Results\n${rawResults.slice(0, 8000)}\n\nSummarize the above search results as bullet points organized by subtopics relevant to the query.` },
    ]);
    return response.content || rawResults.slice(0, 3000);
  } catch {
    return rawResults.slice(0, 3000);
  }
}
