// dotenv/config: Loads environment variables from .env (for API keys, etc.)
import "dotenv/config"
// createGoogleGenerativeAI: For Google Generative AI integration
import { createGoogleGenerativeAI } from "@ai-sdk/google"
// confirm, input, select: For interactive CLI prompts (input, select, confirm)
import { confirm, input, select } from "@inquirer/prompts"
// Client: MCP client and transport for connecting to the server
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
// Types for prompts, tools, etc.
import {
  CreateMessageRequestSchema,
  Prompt,
  PromptMessage,
  Tool,
} from "@modelcontextprotocol/sdk/types.js"
// ai: For text generation and tool orchestration
import { generateText, jsonSchema, ToolSet } from "ai"



// Create MCP client instance with metadata
// Purpose: Identifies the client and declares its capabilities (sampling)
const mcp = new Client(
  {
    name: "text-client-video",
    version: "1.0.0",
  },
  { capabilities: { sampling: {} } }
)



// Set up communication with the MCP server using standard IO
// Purpose: Allows the client to launch and interact with the server process directly
const transport = new StdioClientTransport({
  command: "node",
  args: ["build/server.js"],
  stderr: "ignore",
})



// Prepare the Google AI model for text generation
// Purpose: Enables advanced AI features in the client
const google = createGoogleGenerativeAI({
  apiKey: process.env.GEMINI_API_KEY,
})



// Main function: Entry point for the client
// Purpose: Connects to the server, loads capabilities, and starts the interactive CLI loop
async function main() {
  // Connect to MCP server
  await mcp.connect(transport)

  // Fetch available tools, prompts, resources, and resource templates from the server
  const [{ tools }, { prompts }, { resources }, { resourceTemplates }] =
    await Promise.all([
      mcp.listTools(),
      mcp.listPrompts(),
      mcp.listResources(),
      mcp.listResourceTemplates(),
    ])

  // Set up handler for AI prompt requests from the server
  mcp.setRequestHandler(CreateMessageRequestSchema, async request => {
    const texts: string[] = []
    for (const message of request.params.messages) {
      const text = await handleServerMessagePrompt(message)
      if (text != null) texts.push(text)
    }

    return {
      role: "user",
      model: "gemini-2.0-flash",
      stopReason: "endTurn",
      content: {
        type: "text",
        text: texts.join("\n"),
      },
    }
  })

  // Interactive CLI loop
  // Purpose: Lets the user select actions (tools, resources, prompts, query)
  console.log("You are connected!")
  while (true) {
    const option = await select({
      message: "What would you like to do",
      choices: ["Query", "Tools", "Resources", "Prompts"],
    })

    switch (option) {
      case "Tools":
        // Tool selection and execution
        const toolName = await select({
          message: "Select a tool",
          choices: tools.map(tool => ({
            name: tool.annotations?.title || tool.name,
            value: tool.name,
            description: tool.description,
          })),
        })
        const tool = tools.find(t => t.name === toolName)
        if (tool == null) {
          console.error("Tool not found.")
        } else {
          await handleTool(tool)
        }
        break
      case "Resources":
        // Resource selection and fetching
        const resourceUri = await select({
          message: "Select a resource",
          choices: [
            ...resources.map(resource => ({
              name: resource.name,
              value: resource.uri,
              description: resource.description,
            })),
            ...resourceTemplates.map(template => ({
              name: template.name,
              value: template.uriTemplate,
              description: template.description,
            })),
          ],
        })
        const uri =
          resources.find(r => r.uri === resourceUri)?.uri ??
          resourceTemplates.find(r => r.uriTemplate === resourceUri)
            ?.uriTemplate
        if (uri == null) {
          console.error("Resource not found.")
        } else {
          await handleResource(uri)
        }
        break
      case "Prompts":
        // Prompt selection and execution
        const promptName = await select({
          message: "Select a prompt",
          choices: prompts.map(prompt => ({
            name: prompt.name,
            value: prompt.name,
            description: prompt.description,
          })),
        })
        const prompt = prompts.find(p => p.name === promptName)
        if (prompt == null) {
          console.error("Prompt not found.")
        } else {
          await handlePrompt(prompt)
        }
        break
      case "Query":
        // Freeform query using AI and tools
        await handleQuery(tools)
    }
  }
}


// handleQuery: Handles freeform queries using AI and available tools
// Purpose: Accepts a user query, uses Google AI to generate text, and can invoke tools if needed
async function handleQuery(tools: Tool[]) {
  const query = await input({ message: "Enter your query" })

  const { text, toolResults } = await generateText({
    model: google("gemini-2.0-flash"),
    prompt: query,
    tools: tools.reduce(
      (obj, tool) => ({
        ...obj,
        [tool.name]: {
          description: tool.description,
          parameters: jsonSchema(tool.inputSchema),
          execute: async (args: Record<string, any>) => {
            return await mcp.callTool({
              name: tool.name,
              arguments: args,
            })
          },
        },
      }),
      {} as ToolSet
    ),
  })

  // Display the generated text or tool result
  console.log(
    // @ts-expect-error
    text || toolResults[0]?.result?.content[0]?.text || "No text generated."
  )
}


// handleTool: Handles tool execution
// Purpose: Prompts the user for tool arguments, calls the selected tool on the server, and displays the result
async function handleTool(tool: Tool) {
  const args: Record<string, string> = {}
  for (const [key, value] of Object.entries(
    tool.inputSchema.properties ?? {}
  )) {
    args[key] = await input({
      message: `Enter value for ${key} (${(value as { type: string }).type}):`,
    })
  }

  const res = await mcp.callTool({
    name: tool.name,
    arguments: args,
  })

  // Display the tool result
  console.log((res.content as [{ text: string }])[0].text)
}


// handleResource: Handles resource fetching
// Purpose: Prompts for resource parameters (if needed), fetches the resource from the server, and displays the data
async function handleResource(uri: string) {
  let finalUri = uri
  const paramMatches = uri.match(/{([^}]+)}/g)

  // Prompt for URI parameters if needed
  if (paramMatches != null) {
    for (const paramMatch of paramMatches) {
      const paramName = paramMatch.replace("{", "").replace("}", "")
      const paramValue = await input({
        message: `Enter value for ${paramName}:`,
      })
      finalUri = finalUri.replace(paramMatch, paramValue)
    }
  }

  // Fetch the resource from the server
  const res = await mcp.readResource({
    uri: finalUri,
  })

  // Display the resource data
  console.log(
    JSON.stringify(JSON.parse(res.contents[0].text as string), null, 2)
  )
}


// handlePrompt: Handles prompt execution
// Purpose: Prompts for prompt arguments, sends the prompt to the server, and displays the AI-generated messages
async function handlePrompt(prompt: Prompt) {
  const args: Record<string, string> = {}
  for (const arg of prompt.arguments ?? []) {
    args[arg.name] = await input({
      message: `Enter value for ${arg.name}:`,
    })
  }

  const response = await mcp.getPrompt({
    name: prompt.name,
    arguments: args,
  })

  // Display the AI-generated messages
  for (const message of response.messages) {
    console.log(await handleServerMessagePrompt(message))
  }
}


// handleServerMessagePrompt: Handles server-initiated prompt messages
// Purpose: Displays a message, asks the user if they want to run it, and uses Google AI to generate a response
async function handleServerMessagePrompt(message: PromptMessage) {
  if (message.content.type !== "text") return

  // Display the prompt message
  console.log(message.content.text)
  const run = await confirm({
    message: "Would you like to run the above prompt",
    default: true,
  })

  if (!run) return

  // Generate a response using Google AI
  const { text } = await generateText({
    model: google("gemini-2.0-flash"),
    prompt: message.content.text,
  })

  return text
}

main()
