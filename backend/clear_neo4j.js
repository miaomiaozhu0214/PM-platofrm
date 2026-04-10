import neo4j from 'neo4j-driver';

const NEO4J_URI = process.env.NEO4J_URI || 'bolt://localhost:7687';
const NEO4J_USER = process.env.NEO4J_USER || 'neo4j';
const NEO4J_PASSWORD = process.env.NEO4J_PASSWORD || 'password';

async function main() {
  const driver = neo4j.driver(NEO4J_URI, neo4j.auth.basic(NEO4J_USER, NEO4J_PASSWORD));
  const session = driver.session();
  try {
    console.log('Clearing Neo4j database...');
    const result = await session.run('MATCH (n) DETACH DELETE n');
    console.log(`Deleted ${result.summary.counters.updates().nodesDeleted} nodes and ${result.summary.counters.updates().relationshipsDeleted} relationships.`);
  } catch (err) {
    console.error('Error clearing Neo4j:', err);
  } finally {
    await session.close();
    await driver.close();
  }
}

main();