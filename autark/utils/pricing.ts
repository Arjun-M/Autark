export type ModelPricing = {
    input: number;
    output: number;
  };
  
  export const agentModelPricing: Record<string, ModelPricing> = {
    // === Anthropic / Claude Series ===
    "claude-fable-5-high": { input: 10.00, output: 50.00 },
    "claude-fable-5": { input: 10.00, output: 50.00 },
    "claude-opus-4.8-thinking": { input: 15.00, output: 75.00 },
    "claude-opus-4.8": { input: 15.00, output: 75.00 },
    "claude-opus-4.7-thinking": { input: 15.00, output: 75.00 },
    "claude-opus-4.7": { input: 15.00, output: 75.00 },
    "claude-opus-4.6": { input: 15.00, output: 75.00 },
    "claude-sonnet-4.6": { input: 3.00, output: 15.00 },
    "claude-3.5-sonnet": { input: 3.00, output: 15.00 },
    "claude-haiku-4.5": { input: 1.00, output: 5.00 },
  
    // === OpenAI / GPT Series ===
    "gpt-5.5-xhigh": { input: 5.00, output: 30.00 },
    "gpt-5.5-high": { input: 5.00, output: 30.00 },
    "gpt-5.5": { input: 5.00, output: 30.00 },
    "gpt-5.4-high": { input: 2.50, output: 15.00 },
    "gpt-5.4": { input: 2.50, output: 15.00 },
    "gpt-5.4-mini": { input: 0.75, output: 4.50 },
    "gpt-4o": { input: 2.50, output: 10.00 },
  
    // === DeepSeek Series ===
    "deepseek-v4-pro": { input: 0.435, output: 0.87 },
    "deepseek-v4-flash": { input: 0.10, output: 0.20 },
    "deepseek-r1": { input: 0.14, output: 0.28 },
    "deepseek-chat": { input: 0.14, output: 0.28 },
  
    // === Google / Gemini & Gemma Series ===
    "gemini-3.1-pro-preview": { input: 2.00, output: 12.00 },
    "gemini-3.5-flash": { input: 1.50, output: 9.00 },
    "gemini-3-flash": { input: 0.50, output: 3.00 },
    "gemini-1.5-pro": { input: 1.25, output: 5.00 },
    "gemma-4-31b": { input: 0.10, output: 0.10 },
  
    // === Zhipu AI / GLM Series ===
    "glm-5.2-max": { input: 1.40, output: 4.40 },
    "glm-5.2": { input: 1.40, output: 4.40 },
    "glm-5.1": { input: 1.00, output: 3.00 },
  
    // === xAI / Grok Series ===
    "grok-4.3-high": { input: 1.25, output: 2.50 },
    "grok-4.3": { input: 1.25, output: 2.50 },
    "grok-build-0.1": { input: 1.50, output: 3.00 },
    "grok-2-1212": { input: 2.00, output: 10.00 },
  
    // === Moonshot / Kimi Series ===
    "kimi-k2.7-code": { input: 0.80, output: 4.00 },
    "kimi-k2.6": { input: 0.55, output: 3.20 },
  
    // === MiniMax Series ===
    "minimax-m3": { input: 0.098, output: 1.21 },
    "minimax-m2.7": { input: 0.05, output: 0.50 },
  
    // === Alibaba / Qwen Series ===
    "qwen-3.6-plus": { input: 0.325, output: 1.95 },
    "qwen-3.5-27b": { input: 0.195, output: 1.56 },
    "qwen-2.5-72b-instruct": { input: 0.12, output: 0.12 },
    
    // === Meta / Llama Series ===
    "llama-3.3-70b-instruct": { input: 0.10, output: 0.32 },
    "llama-3.1-405b-instruct": { input: 0.70, output: 0.70 },
  
    // === Nvidia / Nemotron ===
    "nemotron-3-ultra": { input: 0.42, output: 2.61 },
  
    // === Nous Research / Hermes ===
    "hermes-3-llama-3.1-405b": { input: 0.70, output: 0.70 },
    "hermes-3-llama-3.1-70b": { input: 0.15, output: 0.15 },
  
    // === Mistral ===
    "mistral-medium-3-5": { input: 1.50, output: 7.50 },
    "mistral-large-2407": { input: 2.00, output: 6.00 },
  
    // === Fallbacks & Routers ===
    "auto": { input: 0.00, output: 0.00 },
    "free": { input: 0.00, output: 0.00 }
  };
  
  /**
   * Utility function to calculate the total cost of a completion
   */
  export function calculateCost(modelId: string, inputTokens: number, outputTokens: number): number {
    const model = agentModelPricing[modelId];
    if (!model) {
      throw new Error(`Pricing for model ${modelId} not found.`);
    }
    
    const inputCost = (inputTokens / 1_000_000) * model.input;
    const outputCost = (outputTokens / 1_000_000) * model.output;
    
    return inputCost + outputCost;
  }