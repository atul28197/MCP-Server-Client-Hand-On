
// McpServer, ResourceTemplate: From MCP SDK, these are used to create the server and define resource endpoints.
import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js"

// StdioServerTransport: Allows the server to communicate over standard input/output, suitable for CLI or protocol-based integration.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"

// zod: Used for schema validation of tool/prompt inputs.
import { z } from "zod"

// fs/promises: For asynchronous file operations (reading/writing user data).
import fs from "node:fs/promises"

// CreateMessageResultSchema: Used to validate responses from the MCP prompt system.
import { CreateMessageResultSchema } from "@modelcontextprotocol/sdk/types.js"





/*
Create the server instance
 The server name and version are used to identify the server
The capabilities object describes the resources, tools, and prompts that the server supports
The resources, tools, and prompts are defined later in the code
The server will listen for requests on stdin and send responses on stdout
The server will also handle errors and send them to stderr
The server will also handle the connection to the client
*/

const server = new McpServer({
  name: "test-video",
  version: "1.0.0",
  capabilities: {
    resources: {},
    tools: {},
    prompts: {},
  },
})



/*
The server.resource() function also takes five arguments,
the first is the resource name,
the second is the URI template,
the third is an object with metadata about the resource,
the fourth is a function that handles the request,
and the fifth is an optional options object
*/



/*
Purpose: Exposes all user data as a resource.
Flow: When requested, loads users.json, serializes it, and returns it.
Reasoning: Makes user data accessible via a protocol URI, enabling clients to fetch all users.
*/
server.resource(
  "users",
  // client will be sending this uri to fetch all users.
  "users://all",
  {
    description: "Get all users data from the database",
    title: "Users",
    mimeType: "application/json",
  },
  async uri => {
    // const users = await fetch(`https://internal-api/users`)
    const users = await import("./data/users.json", {
      with: { type: "json" },
    }).then(m => m.default)

    return {
      contents: [
        {
          uri: uri.href,
          text: JSON.stringify(users),
          mimeType: "application/json",
        },
      ],
    }
  }
)

/*
 Purpose: Exposes details for a specific user.
 Flow: Loads users, finds the one matching userId, returns their data or an error.
 Reasoning: Enables clients to fetch individual user profiles using a URI template.
*/
server.resource(
  "user-details",
  new ResourceTemplate("users://{userId}/profile", { list: undefined }),
  {
    description: "Get a user's details from the database",
    title: "User Details",
    mimeType: "application/json",
  },
  async (uri, { userId }) => {
    const users = await import("./data/users.json", {
      with: { type: "json" },
    }).then(m => m.default)
    const user = users.find(u => u.id === parseInt(userId as string))

    if (user == null) {
      return {
        contents: [
          {
            uri: uri.href,
            text: JSON.stringify({ error: "User not found" }),
            mimeType: "application/json",
          },
        ],
      }
    }

    return {
      contents: [
        {
          uri: uri.href,
          text: JSON.stringify(user),
          mimeType: "application/json",
        },
      ],
    }
  }
)




/*
The server.tool() function takes five arguments,
the first is the tool name,
the second is the description,
the third is the input schema,
the fourth is an object with metadata about the tool,
the fifth is a function that handles the tool invocation.
*/

/*
 Purpose: Allows clients to add a new user.
 Flow: Validates input, calls createUser, returns success/failure.
 Reasoning: Provides a safe, validated way to add users to the database.
*/
server.tool(
  "create-user",
  "Create a new user in the database",
  {
    name: z.string(),
    email: z.string(),
    address: z.string(),
    phone: z.string(),
  },
  {
    title: "Create User",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  async params => {
    try {
      const id = await createUser(params)

      return {
        content: [{ type: "text", text: `User ${id} created successfully` }],
      }
    } catch {
      return {
        content: [{ type: "text", text: "Failed to save user" }],
      }
    }
  }
)

/*
 Purpose: Generates a random user using fake data.
 Flow: Uses the sampling service to generate a user, parses the response, and saves it.
 Reasoning: Automates user creation with realistic data, useful for testing or demo purposes.
*/
server.tool(
  "create-random-user",
  "Create a random user with fake data",
  {
    title: "Create Random User",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  async () => {
    const res = await server.server.request(
      {
        method: "sampling/createMessage",
        params: {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: "Generate fake user data. The user should have a realistic name, email, address, and phone number. Return this data as a JSON object with no other text or formatter so it can be used with JSON.parse.",
              },
            },
          ],
          maxTokens: 1024,
        },
      },
      CreateMessageResultSchema
    )

    if (res.content.type !== "text") {
      return {
        content: [{ type: "text", text: "Failed to generate user data" }],
      }
    }

    try {
      const fakeUser = JSON.parse(
        res.content.text
          .trim()
          .replace(/^```json/, "")
          .replace(/```$/, "")
          .trim()
      )

      const id = await createUser(fakeUser)
      return {
        content: [{ type: "text", text: `User ${id} created successfully` }],
      }
    } catch {
      return {
        content: [{ type: "text", text: "Failed to generate user data" }],
      }
    }
  }
)



/*
 server.prompt() function takes four arguments.
 The first is the prompt name,
 the second is the description,
 the third is the input schema,
 and the fourth is a function that handles the prompt invocation.
*/


/*
 Purpose: Defines a prompt for generating fake user data based on a name.
 Flow: When called, returns a message for the AI to process.
 Reasoning: Used by tools to generate realistic user data for a given name.
*/
server.prompt(
  "generate-fake-user",
  "Generate a fake user based on a given name",
  {
    name: z.string(),
  },
  ({ name }) => {
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Generate a fake user with the name ${name}. The user should have a realistic email, address, and phone number.`,
          },
        },
      ],
    }
  }
)

async function createUser(user: {
  name: string
  email: string
  address: string
  phone: string
}) {

  /*
    // Insert the new user into the database and return the new user's id
    const result = await pool.query(
      "INSERT INTO users (name, email, address, phone) VALUES ($1, $2, $3, $4) RETURNING id",
      [user.name, user.email, user.address, user.phone]
    );
    return result.rows[0].id;
  */

  const users = await import("./data/users.json", {
    with: { type: "json" },
  }).then(m => m.default)

  const id = users.length + 1

  users.push({ id, ...user })

  await fs.writeFile("./src/data/users.json", JSON.stringify(users, null, 2))

  return id
}

/*
Main function to start the server
Purpose: Starts the server and connects it to the transport.
Flow: Instantiates transport, connects server, begins listening for requests.
Reasoning: Entry point for the server, required for MCP protocol communication.
*/

async function main() {
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main()

/*
Overall Flow
Startup: Server is created, resources/tools/prompts registered.
Transport: Uses standard IO for communication.
Resource Requests: Clients can fetch all users or specific user details.
Tool Usage: Clients can create users (manual or random).
Prompt Usage: Tools use prompts to generate fake data.
Persistence: All user data is stored in users.json.
*/
