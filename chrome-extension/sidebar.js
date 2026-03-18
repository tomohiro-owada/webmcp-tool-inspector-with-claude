/**
 * WebMCP Claude Bridge - sidebar.js
 * Original: Copyright 2026 Google LLC (Apache-2.0)
 * Modified: Gemini → Claude Code (-p) via local bridge server
 */

const statusDiv = document.getElementById('status');
const tbody = document.getElementById('tableBody');
const thead = document.getElementById('tableHeaderRow');
const copyToClipboard = document.getElementById('copyToClipboard');
const copyAsScriptToolConfig = document.getElementById('copyAsScriptToolConfig');
const copyAsJSON = document.getElementById('copyAsJSON');
const toolNames = document.getElementById('toolNames');
const inputArgsText = document.getElementById('inputArgsText');
const executeBtn = document.getElementById('executeBtn');
const toolResults = document.getElementById('toolResults');
const userPromptText = document.getElementById('userPromptText');
const promptBtn = document.getElementById('promptBtn');
const traceBtn = document.getElementById('traceBtn');
const resetBtn = document.getElementById('resetBtn');
const promptResults = document.getElementById('promptResults');
const bridgeUrlInput = document.getElementById('bridgeUrl');

// Inject content script first.
(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.tabs.sendMessage(tab.id, { action: 'LIST_TOOLS' });
  } catch (error) {
    statusDiv.textContent = error;
    statusDiv.hidden = false;
    copyToClipboard.hidden = true;
  }
})();

let currentTools;
let trace = [];

// Listen for the results coming back from content.js
chrome.runtime.onMessage.addListener(async ({ message, tools, url }, sender) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (sender.tab && sender.tab.id !== tab.id) return;

  tbody.innerHTML = '';
  thead.innerHTML = '';
  toolNames.innerHTML = '';

  statusDiv.textContent = message;
  statusDiv.hidden = !message;

  currentTools = tools;

  if (!tools || tools.length === 0) {
    const row = document.createElement('tr');
    row.innerHTML = `<td colspan="100%"><i>No tools registered yet in ${url || tab.url}</i></td>`;
    tbody.appendChild(row);
    inputArgsText.value = '';
    inputArgsText.disabled = true;
    toolNames.disabled = true;
    executeBtn.disabled = true;
    copyToClipboard.hidden = true;
    return;
  }

  inputArgsText.disabled = false;
  toolNames.disabled = false;
  executeBtn.disabled = false;
  copyToClipboard.hidden = false;

  const keys = Object.keys(tools[0]);
  keys.forEach((key) => {
    const th = document.createElement('th');
    th.textContent = key;
    thead.appendChild(th);
  });

  tools.forEach((item) => {
    const row = document.createElement('tr');
    keys.forEach((key) => {
      const td = document.createElement('td');
      try {
        td.innerHTML = `<pre>${JSON.stringify(JSON.parse(item[key]), '', '  ')}</pre>`;
      } catch (error) {
        td.textContent = item[key];
      }
      row.appendChild(td);
    });
    tbody.appendChild(row);

    const option = document.createElement('option');
    option.textContent = `"${item.name}"`;
    option.value = item.name;
    option.dataset.inputSchema = item.inputSchema;
    toolNames.appendChild(option);
  });
  updateDefaultValueForInputArgs();
});

tbody.ondblclick = () => {
  tbody.classList.toggle('prettify');
};

copyAsScriptToolConfig.onclick = async () => {
  const text = currentTools
    .map((tool) => {
      return `\
script_tools {
  name: "${tool.name}"
  description: "${tool.description}"
  input_schema: ${JSON.stringify(tool.inputSchema || { type: 'object', properties: {} })}
}`;
    })
    .join('\r\n');
  await navigator.clipboard.writeText(text);
};

copyAsJSON.onclick = async () => {
  const tools = currentTools.map((tool) => {
    return {
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema
        ? JSON.parse(tool.inputSchema)
        : { type: 'object', properties: {} },
    };
  });
  await navigator.clipboard.writeText(JSON.stringify(tools, '', '  '));
};

// --- Claude Bridge ---

function getBridgeUrl() {
  return bridgeUrlInput.value.replace(/\/+$/, '');
}

async function callClaude(prompt) {
  const url = `${getBridgeUrl()}/prompt`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Bridge error (${response.status}): ${body}`);
  }
  const data = await response.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

function buildToolsDescription() {
  if (!currentTools || currentTools.length === 0) return 'ツールなし';
  return currentTools.map((tool) => {
    const schema = tool.inputSchema ? JSON.parse(tool.inputSchema) : {};
    return `Tool: ${tool.name}\nDescription: ${tool.description}\nInput Schema: ${JSON.stringify(schema, null, 2)}`;
  }).join('\n\n');
}

userPromptText.onkeydown = (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    promptBtn.click();
  }
};

promptBtn.onclick = async () => {
  const userMessage = userPromptText.value.trim();
  if (!userMessage) return;

  promptBtn.disabled = true;
  userPromptText.value = '';
  logPrompt(`User: "${userMessage}"`);

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Step 1: get-form-structure があれば呼んでフォーム構造を取得
    let formStructure = '';
    const structureTool = currentTools?.find(t => t.name === 'get-form-structure');
    if (structureTool) {
      logPrompt('フォーム構造を取得中...');
      const structureResult = await executeTool(tab.id, 'get-form-structure', '{}');
      formStructure = `\n\n現在のフォーム構造:\n${structureResult}`;
      logPrompt('フォーム構造取得完了');
    }

    // Step 2: Claude にプロンプトを送信
    const toolsDesc = buildToolsDescription();
    const prompt = `あなたはWebページのフォーム入力を代行するAIアシスタントです。

以下のWebMCPツールが利用可能です:
${toolsDesc}
${formStructure}

ユーザーの指示:
${userMessage}

以下のルールに従ってください:
1. まずユーザーの指示を理解し、適切なツールと引数を決定してください
2. 回答は必ず以下のJSON形式のみで返してください（説明文は不要）:
{"tool": "ツール名", "args": {引数}}
3. get-form-structure は呼ばないでください（既に実行済みです）
4. フォーム構造の options から正しい id を選んでください`;

    logPrompt('Claude に問い合わせ中...');
    trace.push({ userPrompt: userMessage, prompt });
    const result = await callClaude(prompt);
    logPrompt(`Claude: ${result}`);
    trace.push({ claudeResult: result });

    // Step 3: Claude の回答からツール呼び出しを実行
    try {
      const jsonMatch = result.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, result];
      const parsed = JSON.parse(jsonMatch[1].trim());
      if (parsed.tool && parsed.args !== undefined) {
        const argsStr = JSON.stringify(parsed.args);
        logPrompt(`ツール実行: "${parsed.tool}" with ${argsStr}`);
        const toolResult = await executeTool(tab.id, parsed.tool, argsStr);
        logPrompt(`結果: ${toolResult}`);
        trace.push({ toolCall: parsed, toolResult });
      }
    } catch (parseError) {
      logPrompt('(Claude の回答をそのまま表示しています)');
    }
  } catch (error) {
    logPrompt(`⚠️ Error: ${error.message}`);
    trace.push({ error: error.message });
  } finally {
    promptBtn.disabled = false;
  }
};

resetBtn.onclick = () => {
  trace = [];
  userPromptText.value = '';
  promptResults.textContent = '';
};

traceBtn.onclick = async () => {
  const text = JSON.stringify(trace, '', ' ');
  await navigator.clipboard.writeText(text);
};

executeBtn.onclick = async () => {
  toolResults.textContent = '';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const name = toolNames.selectedOptions[0].value;
  const inputArgs = inputArgsText.value;
  toolResults.textContent = await executeTool(tab.id, name, inputArgs).catch(
    (error) => `⚠️ Error: "${error}"`,
  );
};

async function executeTool(tabId, name, inputArgs) {
  try {
    const result = await chrome.tabs.sendMessage(tabId, {
      action: 'EXECUTE_TOOL',
      name,
      inputArgs,
    });
    if (result !== null) return result;
  } catch (error) {
    if (!error.message.includes('message channel is closed')) throw error;
  }
  await waitForPageLoad(tabId);
  return await chrome.tabs.sendMessage(tabId, {
    action: 'GET_CROSS_DOCUMENT_SCRIPT_TOOL_RESULT',
  });
}

toolNames.onchange = updateDefaultValueForInputArgs;

function updateDefaultValueForInputArgs() {
  const inputSchema = toolNames.selectedOptions[0].dataset.inputSchema || '{}';
  const template = generateTemplateFromSchema(JSON.parse(inputSchema));
  inputArgsText.value = JSON.stringify(template, '', ' ');
}

// Utils

function logPrompt(text) {
  promptResults.textContent += `${text}\n`;
  promptResults.scrollTop = promptResults.scrollHeight;
}

function generateTemplateFromSchema(schema) {
  if (!schema || typeof schema !== 'object') return null;
  if (schema.hasOwnProperty('const')) return schema.const;
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) return generateTemplateFromSchema(schema.oneOf[0]);
  if (schema.hasOwnProperty('default')) return schema.default;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];

  switch (schema.type) {
    case 'object':
      const obj = {};
      if (schema.properties) {
        Object.keys(schema.properties).forEach((key) => {
          obj[key] = generateTemplateFromSchema(schema.properties[key]);
        });
      }
      return obj;
    case 'array':
      return schema.items ? [generateTemplateFromSchema(schema.items)] : [];
    case 'string':
      if (schema.enum && schema.enum.length > 0) return schema.enum[0];
      return 'example_string';
    case 'number':
    case 'integer':
      if (schema.minimum !== undefined) return schema.minimum;
      return 0;
    case 'boolean':
      return false;
    case 'null':
      return null;
    default:
      return {};
  }
}

function waitForPageLoad(tabId) {
  return new Promise((resolve) => {
    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

document.querySelectorAll('.collapsible-header').forEach((header) => {
  header.addEventListener('click', () => {
    header.classList.toggle('collapsed');
    const content = header.nextElementSibling;
    if (content?.classList.contains('section-content')) {
      content.classList.toggle('is-hidden');
    }
  });
});
