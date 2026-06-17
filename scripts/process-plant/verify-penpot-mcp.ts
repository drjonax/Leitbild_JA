import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const mcpsPath = process.env.LEITBILD_MCP_DESCRIPTORS_PATH

if (!mcpsPath) {
  console.error('Missing LEITBILD_MCP_DESCRIPTORS_PATH. Point it to your Cursor MCP descriptors directory.')
  process.exit(1)
}

const entries = readdirSync(mcpsPath, { withFileTypes: true })
const penpotDirectories = entries
  .filter(entry => entry.isDirectory() && entry.name.toLowerCase().includes('penpot'))
  .map(entry => entry.name)

if (penpotDirectories.length === 0) {
  console.error(`No Penpot MCP server descriptors found under ${mcpsPath}.`)
  process.exit(2)
}

const details = penpotDirectories.map(directory => {
  const toolsPath = join(mcpsPath, directory, 'tools')
  try {
    const toolCount = readdirSync(toolsPath).filter(file => file.endsWith('.json')).length
    return { directory, toolCount }
  } catch {
    return { directory, toolCount: 0 }
  }
})

for (const detail of details) {
  if (detail.toolCount === 0) {
    console.error(`Penpot MCP server ${detail.directory} has no tool descriptors.`)
    process.exit(3)
  }
}

for (const detail of details) {
  const metadataPath = join(mcpsPath, detail.directory, 'SERVER_METADATA.json')
  const metadataExists = statSync(metadataPath, { throwIfNoEntry: false }) !== undefined
  console.log(`${detail.directory}: tools=${detail.toolCount}, metadata=${metadataExists ? 'yes' : 'no'}`)
}

console.log('Penpot MCP descriptors verified.')
