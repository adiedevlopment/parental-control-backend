const mysql = require('mysql2/promise');

async function testConnection() {
  try {
    const connection = await mysql.createConnection({
      host: 'localhost',
      user: 'root',
      password: '123456',  // Your MySQL password
      database: 'parental_control'
    });
    
    console.log('✅ Connected to MySQL!');
    
    const [rows] = await connection.execute('SELECT * FROM users LIMIT 1');
    console.log('Users table exists, has', rows.length, 'rows');
    
    await connection.end();
  } catch (error) {
    console.error('❌ Connection failed:', error.message);
    console.error('Error code:', error.code);
  }
}

testConnection();