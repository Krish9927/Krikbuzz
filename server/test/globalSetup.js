import { MongoMemoryServer } from 'mongodb-memory-server';

// One MongoDB for the whole run; each test file uses its own database (see helpers/db.js).
let mongo;

export async function setup(project) {
  mongo = await MongoMemoryServer.create();
  project.provide('mongoUri', mongo.getUri());
}

export async function teardown() {
  await mongo?.stop();
}
