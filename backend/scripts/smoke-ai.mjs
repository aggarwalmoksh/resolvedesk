import assert from "node:assert/strict";
import { triageProvider } from "../src/ai/triageProvider.js";
const provider = triageProvider();

const examples = [
  {
    text: "Mera order abhi tak nahi aaya. Event 30 minutes mein start hai.",
    category: "delivery",
    priority: "high",
  },
  {
    text: "Unauthorized charges are still going through on my card.",
    category: "billing",
    priority: "urgent",
  },
];

try {
  for (const example of examples) {
    const result = await provider.classify(example.text);
    console.log(JSON.stringify(result, null, 2));
    assert.equal(result.category, example.category);
    assert.equal(result.priority, example.priority);
  }
} catch (error) {
  console.error(`${provider.name} smoke test failed: ${error.message}`);
  if (error.cause?.code) console.error(`Network error: ${error.cause.code}`);
  process.exitCode = 1;
}
