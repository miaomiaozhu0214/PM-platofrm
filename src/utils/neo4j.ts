import neo4j, { Driver, Record } from 'neo4j-driver';
import { logger } from './logger';

// 默认连接配置，可通过环境变量覆盖
const NEO4J_URI = process.env.NEO4J_URI || 'bolt://localhost:7687';
const NEO4J_USER = process.env.NEO4J_USER || 'neo4j';
const NEO4J_PASSWORD = process.env.NEO4J_PASSWORD || 'password';

import type { OntologyRelation } from '../types'

let driver: Driver;

export function getNeo4jDriver() {
  if (!driver) {
    try {
      driver = neo4j.driver(NEO4J_URI, neo4j.auth.basic(NEO4J_USER, NEO4J_PASSWORD));
      logger.info(`[Neo4j] Connected to ${NEO4J_URI}`);
    } catch (error) {
      logger.error(`[Neo4j] Connection failed: ${error}`);
    }
  }
  return driver;
}

export async function closeNeo4jDriver() {
  if (driver) {
    await driver.close();
    logger.info('[Neo4j] Driver closed');
  }
}

/**
 * 将提取到的带属性的 Ontology 三元组写入 Neo4j 数据库
 */
export async function writeOntologyToNeo4j(
  productLineId: string,
  relations: OntologyRelation[]
) {
  const session = getNeo4jDriver().session();
  try {
    for (const rel of relations) {
      const fromType = rel.from.type || 'Entity';
      const toType = rel.to.type || 'Entity';
      const relType = (rel.relationType || 'RELATED_TO').toUpperCase().replace(/\s+/g, '_');

      const query = `
        MERGE (s:${fromType} {name: $fromName, productLineId: $productLineId})
        SET s += $fromProps
        MERGE (o:${toType} {name: $toName, productLineId: $productLineId})
        SET o += $toProps
        MERGE (s)-[r:${relType}]->(o)
        SET r += $relProps
      `;

      await session.run(query, {
        productLineId,
        fromName: rel.from.name,
        fromProps: rel.from.properties || {},
        toName: rel.to.name,
        toProps: rel.to.properties || {},
        relProps: rel.properties || {}
      });
    }
    
    logger.info(`[Neo4j] Successfully wrote ${relations.length} ontology relations for productLine ${productLineId}`);
  } catch (error) {
    logger.error(`[Neo4j] Error writing ontology relations: ${error}`);
  } finally {
    await session.close();
  }
}

/**
 * 根据关键词查询受影响的下游节点
 */
export async function getRelatedEntities(productLineId: string, keywords: string[]): Promise<string[]> {
  if (!keywords || keywords.length === 0) return [];
  
  const session = getNeo4jDriver().session();
  try {
    // 查找与这些关键词相关的节点（1到2度跳数）
    const result = await session.run(
      `
      MATCH (n)-[*1..2]-(related)
      WHERE n.productLineId = $productLineId 
        AND any(kw IN $keywords WHERE n.name CONTAINS kw)
      RETURN DISTINCT related.name AS name, labels(related) AS labels
      LIMIT 20
      `,
      { productLineId, keywords }
    );

    const relatedNames = result.records.map((record: Record) => {
      const name = record.get('name');
      const labels = record.get('labels');
      return `${name} (${labels.join(', ')})`;
    });

    logger.info(`[Neo4j] Found ${relatedNames.length} related entities for keywords: ${keywords.join(',')}`);
    return relatedNames;
  } catch (error) {
    logger.error(`[Neo4j] Error querying related entities: ${error}`);
    return [];
  } finally {
    await session.close();
  }
}

/**
 * 获取当前产品线的所有核心实体名称摘要，供大模型提取时作为已有词汇参考
 */
export async function getAllEntitiesSummary(productLineId: string): Promise<string[]> {
  const session = getNeo4jDriver().session();
  try {
    const result = await session.run(
      `
      MATCH (n)
      WHERE n.productLineId = $productLineId
      RETURN DISTINCT n.name AS name, labels(n) AS labels
      LIMIT 200
      `,
      { productLineId }
    );

    const entities = result.records.map((record: Record) => {
      const name = record.get('name');
      const labels = record.get('labels');
      return `${name} (${labels.join(', ')})`;
    });

    return entities;
  } catch (error) {
    logger.error(`[Neo4j] Error querying all entities summary: ${error}`);
    return [];
  } finally {
    await session.close();
  }
}

/**
 * 清理指定产品线的所有知识图谱数据
 * @param productLineId 产品线ID
 */
export async function clearProductLineGraph(productLineId: string): Promise<void> {
  const session = getNeo4jDriver().session();
  try {
    logger.info(`[Neo4j] Clearing knowledge graph for productLine ${productLineId}...`);
    const result = await session.run(
      `
      MATCH (n {productLineId: $productLineId})
      DETACH DELETE n
      `,
      { productLineId }
    );
    logger.info(`[Neo4j] Successfully cleared knowledge graph for productLine ${productLineId}. Deleted ${result.summary.counters.updates().nodesDeleted} nodes.`);
  } catch (error) {
    logger.error(`[Neo4j] Error clearing knowledge graph for productLine ${productLineId}: ${error}`);
  } finally {
    await session.close();
  }
}