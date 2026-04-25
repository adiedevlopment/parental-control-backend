const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const http = require('http');
const socketIo = require('socket.io');
const os = require('os');

dotenv.config();

const app = express();
const server = http.createServer(app);

// Socket.io with CORS
const io = socketIo(server, {
  cors: { 
    origin: "*", 
    methods: ["GET", "POST"],
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization"]
  }
});

// Enhanced CORS for web
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));

app.use(express.json());

// Test route - add this before any other routes
app.get("/", (req, res) => {
  res.send("Parental Control API Running 🚀");
});

// Database connection pool
const pool = mysql.createPool({
  host: 'localhost',
  user: 'root',
  password: '123456',  // Agar password hai to yahan daalo
  database: 'parental_control',
  waitForConnections: true,
  connectionLimit: 10,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0
});

(async () => {
  try {
    const connection = await pool.getConnection();
    console.log('✅ MySQL connected successfully');
    connection.release();
  } catch (err) {
    console.error('❌ MySQL connection failed:', err.message);
  }
})();

// ============ AUTH ROUTES ============
app.post('/api/auth/register', async (req, res) => {
  const { email, password, role, parentId } = req.body;
  
  console.log('=========================================');
  console.log('📝 REGISTER REQUEST RECEIVED');
  console.log('Email:', email);
  console.log('Role:', role);
  console.log('Password length:', password ? password.length : 0);
  console.log('=========================================');
  
  if (!email || !password || !role) {
    console.log('❌ Missing fields');
    return res.status(400).json({ error: 'Missing required fields' });
  }
  
  try {
    // Check if email exists
    console.log('🔍 Checking if email exists...');
    const [existing] = await pool.execute('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length > 0) {
      console.log('❌ Email already exists');
      return res.status(400).json({ error: 'Email already registered' });
    }
    
    // Hash password
    console.log('🔐 Hashing password...');
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Insert user
    console.log('💾 Inserting user into database...');
    const [result] = await pool.execute(
      'INSERT INTO users (email, password_hash, role, parent_id) VALUES (?, ?, ?, ?)',
      [email, hashedPassword, role, parentId || null]
    );
    
    console.log('✅ User inserted! ID:', result.insertId);
    
    // Generate token
    const token = jwt.sign(
      { id: result.insertId, email, role },
      process.env.JWT_SECRET || 'my_secret_key_12345'
    );
    
    console.log('✅ Token generated');
    console.log('=========================================');
    
    res.json({ 
      token, 
      user: { id: result.insertId, email, role } 
    });
    
  } catch (error) {
    console.error('❌ ERROR DETAILS:', error);
    console.error('Error code:', error.code);
    console.error('Error message:', error.message);
    console.log('=========================================');
    
    // Send specific error message
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  
  try {
    console.log('Login attempt:', email);
    
    const [users] = await pool.execute('SELECT * FROM users WHERE email = ?', [email]);
    if (users.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }
    
    const valid = await bcrypt.compare(password, users[0].password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid password' });
    }
    
    const token = jwt.sign(
      { id: users[0].id, email: users[0].email, role: users[0].role },
      process.env.JWT_SECRET || 'your_secret_key_here'
    );
    
    console.log('Login successful:', users[0].id);
    res.json({ token, user: users[0] });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============ DEVICE MANAGEMENT ============
app.post('/api/devices/register', async (req, res) => {
  const { userId, deviceUniqueId, deviceName } = req.body;
  
  try {
    await pool.execute(
      'INSERT INTO devices (user_id, device_unique_id, device_name, last_active) VALUES (?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE last_active = NOW()',
      [userId, deviceUniqueId, deviceName]
    );
    res.json({ success: true });
  } catch (error) {
    console.error('Device register error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============ SCREEN TIME ============
app.post('/api/screentime/log', async (req, res) => {
  const { deviceUniqueId, packageName, appName, usageMinutes, date } = req.body;
  
  try {
    const [device] = await pool.execute('SELECT id FROM devices WHERE device_unique_id = ?', [deviceUniqueId]);
    if (device.length === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }
    
    await pool.execute(
      'INSERT INTO app_usage (device_id, package_name, app_name, usage_minutes, date) VALUES (?, ?, ?, ?, ?)',
      [device[0].id, packageName, appName, usageMinutes, date]
    );
    res.json({ success: true });
  } catch (error) {
    console.error('Screen time log error:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/screentime/report/:deviceId/:date', async (req, res) => {
  const { deviceId, date } = req.params;
  
  try {
    const [logs] = await pool.execute(
      'SELECT * FROM app_usage WHERE device_id = ? AND date = ? ORDER BY usage_minutes DESC',
      [deviceId, date]
    );
    res.json(logs);
  } catch (error) {
    console.error('Report error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============ APP BLOCKING ============
app.post('/api/blocked-apps', async (req, res) => {
  const { deviceUniqueId, packageName, scheduleStart, scheduleEnd } = req.body;
  
  try {
    const [device] = await pool.execute('SELECT id FROM devices WHERE device_unique_id = ?', [deviceUniqueId]);
    if (device.length === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }
    
    await pool.execute(
      'INSERT INTO blocked_apps (device_id, package_name, schedule_start, schedule_end) VALUES (?, ?, ?, ?)',
      [device[0].id, packageName, scheduleStart || '00:00:00', scheduleEnd || '23:59:59']
    );
    
    io.to(`device_${deviceUniqueId}`).emit('block_app', { packageName });
    res.json({ success: true });
  } catch (error) {
    console.error('Block app error:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/blocked-apps/:deviceUniqueId', async (req, res) => {
  const { deviceUniqueId } = req.params;
  
  try {
    const [device] = await pool.execute('SELECT id FROM devices WHERE device_unique_id = ?', [deviceUniqueId]);
    if (device.length === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }
    
    const [blocked] = await pool.execute('SELECT * FROM blocked_apps WHERE device_id = ?', [device[0].id]);
    res.json(blocked);
  } catch (error) {
    console.error('Get blocked apps error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============ LOCATION TRACKING ============
app.post('/api/location/update', async (req, res) => {
  const { deviceUniqueId, latitude, longitude } = req.body;
  
  try {
    const [device] = await pool.execute('SELECT id, user_id FROM devices WHERE device_unique_id = ?', [deviceUniqueId]);
    if (device.length === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }
    
    await pool.execute(
      'INSERT INTO location_history (device_id, latitude, longitude, timestamp) VALUES (?, ?, ?, NOW())',
      [device[0].id, latitude, longitude]
    );
    
    const [geofences] = await pool.execute('SELECT * FROM geofences WHERE device_id = ?', [device[0].id]);
    for (const fence of geofences) {
      const distance = calculateDistance(latitude, longitude, fence.latitude, fence.longitude);
      if (distance > fence.radius_meters) {
        io.to(`parent_${device[0].user_id}`).emit('geofence_alert', {
          deviceId: deviceUniqueId,
          placeName: fence.place_name,
          message: `Child left ${fence.place_name}`
        });
      }
    }
    
    res.json({ success: true });
  } catch (error) {
    console.error('Location update error:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/location/history/:deviceUniqueId', async (req, res) => {
  const { deviceUniqueId } = req.params;
  
  try {
    const [device] = await pool.execute('SELECT id FROM devices WHERE device_unique_id = ?', [deviceUniqueId]);
    if (device.length === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }
    
    const [locations] = await pool.execute(
      'SELECT latitude, longitude, timestamp FROM location_history WHERE device_id = ? ORDER BY timestamp DESC LIMIT 100',
      [device[0].id]
    );
    res.json(locations);
  } catch (error) {
    console.error('Location history error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============ SOS ALERTS ============
app.post('/api/sos', async (req, res) => {
  const { deviceUniqueId, latitude, longitude } = req.body;
  
  try {
    const [device] = await pool.execute('SELECT id, user_id FROM devices WHERE device_unique_id = ?', [deviceUniqueId]);
    if (device.length === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }
    
    await pool.execute(
      'INSERT INTO sos_alerts (device_id, latitude, longitude, created_at) VALUES (?, ?, ?, NOW())',
      [device[0].id, latitude, longitude]
    );
    
    io.to(`parent_${device[0].user_id}`).emit('sos_alert', {
      deviceId: deviceUniqueId,
      latitude,
      longitude,
      message: '🚨 SOS Alert from child!'
    });
    
    res.json({ success: true });
  } catch (error) {
    console.error('SOS error:', error);
    res.status(500).json({ error: error.message });
  }
});


// Get all children for a parent

// Get all children for a parent
app.get('/api/users/:parentId/children', async (req, res) => {
  const { parentId } = req.params;
  
  try {
    const [children] = await pool.execute(
      `SELECT 
        u.id, 
        u.email, 
        u.role,
        d.id as device_id,
        d.device_name, 
        d.device_unique_id, 
        d.last_active,
        COALESCE(CAST(SUM(au.usage_minutes) AS SIGNED), 0) as usage_today
      FROM users u
      LEFT JOIN devices d ON u.id = d.user_id
      LEFT JOIN app_usage au ON d.id = au.device_id AND au.date = CURDATE()
      WHERE u.parent_id = ? AND u.role = 'child'
      GROUP BY u.id, d.id`,
      [parentId]
    );
    
    console.log('📱 Children data:', children);
    
    // Format response with usage_today as integer
    const formattedChildren = children.map(child => ({
      id: child.id,
      email: child.email,
      role: child.role,
      device_name: child.device_name || 'No Device',
      device_unique_id: child.device_unique_id || 'unknown',
      last_active: child.last_active,
      usage_today: parseInt(child.usage_today) || 0  // Ensure integer
    }));
    
    res.json(formattedChildren);
  } catch (error) {
    console.error('Error getting children:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update screen time limit
app.post('/api/screentime/limit', async (req, res) => {
  const { deviceUniqueId, dailyLimit } = req.body;
  
  try {
    const [device] = await pool.execute('SELECT id FROM devices WHERE device_unique_id = ?', [deviceUniqueId]);
    if (device.length === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }
    
    await pool.execute(
      'INSERT INTO screen_time_settings (device_id, daily_limit_minutes) VALUES (?, ?) ON DUPLICATE KEY UPDATE daily_limit_minutes = ?',
      [device[0].id, dailyLimit, dailyLimit]
    );
    
    res.json({ success: true });
  } catch (error) {
    console.error('Error setting limit:', error);
    res.status(500).json({ error: error.message });
  }
});



function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;
  
  const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ/2) * Math.sin(Δλ/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

function getLocalIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

io.on('connection', (socket) => {
  console.log('🔌 New client connected:', socket.id);
  
  socket.on('register_parent', (parentId) => {
    socket.join(`parent_${parentId}`);
    console.log(`👨‍👩‍👧 Parent ${parentId} registered`);
  });
  
  socket.on('register_child', (deviceUniqueId) => {
    socket.join(`device_${deviceUniqueId}`);
    console.log(`📱 Child device ${deviceUniqueId} registered`);
  });
  
  socket.on('disconnect', () => {
    console.log('🔌 Client disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`
╔══════════════════════════════════════════════════════╗
║     🚀 PARENTAL CONTROL API SERVER RUNNING 🚀        ║
╠══════════════════════════════════════════════════════╣
║  Local:    http://localhost:${PORT}                  ║
║  Network:  http://${getLocalIp()}:${PORT}            ║
╚══════════════════════════════════════════════════════╝
  `);
});