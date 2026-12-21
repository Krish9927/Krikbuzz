/**
 * The LLM interface the rest of the server uses. The real provider arrives in the AI branch;
 * until then a fake is installed. Swap it with setLlm (tests do this too).
 *
 * classifyAbuse(text) -> Promise<{ abusive: boolean }>
 */
export function createFakeLlm() {
  return {
    async classifyAbuse() {
      return { abusive: false }; // the local blocklist is the only filter for now
    },
  };
}

let llm = createFakeLlm();

export const getLlm = () => llm;
export const setLlm = (next) => {
  llm = next;
};
