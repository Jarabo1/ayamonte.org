// Script to create Turso database
// Run with: node create_turso_db.js

const { execSync } = require('child_process');

try {
  // Login to Turso
  console.log('Logging in to Turso...');
  execSync('turso auth login', { cwd: 'G:\\curros\\ayamonte-org', stdio: 'inherit' });
  
  // Create database
  console.log('Creating database ayamonte-db...');
  execSync('turso db create ayamonte-db', { cwd: 'G:\\curros\\ayamonte-org', stdio: 'inherit' });
  
  // Set up local connection
  console.log('Setting up local connection...');
  execSync('turso db remote add ayamonte-db-local http://localhost:8080', { cwd: 'G:\\curros\\ayamonte-org', stdio: 'inherit' });
  
  console.log('\\nDatabase created successfully!');
} catch (err) {
  console.error('Error:', err.message);
  process.exit(1);
}