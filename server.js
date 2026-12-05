require("dotenv").config();

const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const app = express();

app.use(cors());
app.use(express.json());

const users = [];

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET must be configured");
}

function authenticate(req, res, next) {
  const token = req.headers.authorization?.split(" ")[1];

  if (!token) {
    return res.status(401).json({ message: "Login required" });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}

app.get("/", (req, res) => {
  res.json({
    name: "WAKUNDU-PAY NETWORKS",
    status: "Backend running",
    currency: "KES"
  });
});

// Customer registration
app.post("/api/register", async (req, res) => {
  try {
    const { name, phone, password } = req.body;

    if (!name || !phone || !password) {
      return res.status(400).json({
        message: "Name, phone and password are required"
      });
    }

    if (!/^254\d{9}$/.test(phone)) {
      return res.status(400).json({
        message: "Use phone format 2547XXXXXXXX"
      });
    }

    if (password.length < 10) {
      return res.status(400).json({
        message: "Password must have at least 10 characters"
      });
    }

    if (users.some(user => user.phone === phone)) {
      return res.status(409).json({
        message: "Phone number already registered"
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const user = {
      id: Date.now().toString(),
      name,
      phone,
      passwordHash,
      status: "PENDING_APPROVAL",
      createdAt: new Date().toISOString()
    };

    users.push(user);

    res.status(201).json({
      message: "Registration received. Awaiting admin approval.",
      customerId: user.id,
      status: user.status
    });

  } catch (error) {
    res.status(500).json({ message: "Registration failed" });
  }
});

// Customer login
app.post("/api/login", async (req, res) => {
  const { phone, password } = req.body;

  const user = users.find(item => item.phone === phone);

  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({
      message: "Invalid phone number or password"
    });
  }

  if (user.status !== "ACTIVE") {
    return res.status(403).json({
      message: "Account is awaiting approval or verification"
    });
  }

  const token = jwt.sign(
    { id: user.id, phone: user.phone },
    JWT_SECRET,
    { expiresIn: "2h" }
  );

  res.json({
    message: "Login successful",
    token,
    customer: {
      id: user.id,
      name: user.name,
      phone: user.phone
    }
  });
});

// Customer profile
app.get("/api/profile", authenticate, (req, res) => {
  const user = users.find(item => item.id === req.user.id);

  if (!user) {
    return res.status(404).json({ message: "Customer not found" });
  }

  res.json({
    id: user.id,
    name: user.name,
    phone: user.phone,
    status: user.status
  });
});

app.listen(PORT, () => {
  console.log(`WAKUNDU-PAY API running on port ${PORT}`);
});
