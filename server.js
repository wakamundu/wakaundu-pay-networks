require("dotenv").config();

const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const prisma = require("./prisma");

const app = express();

app.use(cors());
app.use(express.json({ limit: "20kb" }));

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is required");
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
    return res.status(401).json({ message: "Invalid token" });
  }
}

app.get("/", (req, res) => {
  res.json({
    name: "WAKUNDU-PAY NETWORKS",
    status: "API online",
    currency: "KES"
  });
});

// REGISTER CUSTOMER
app.post("/api/register", async (req, res) => {
  try {
    const { name, phone, password } = req.body;

    if (!name || !phone || !password) {
      return res.status(400).json({
        message: "All fields are required"
      });
    }

    if (!/^254\d{9}$/.test(phone)) {
      return res.status(400).json({
        message: "Use phone format 2547XXXXXXXX"
      });
    }

    if (password.length < 10) {
      return res.status(400).json({
        message: "Password must be at least 10 characters"
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const user = await prisma.user.create({
      data: {
        name,
        phone,
        passwordHash,
        status: "PENDING_APPROVAL",
        role: "CUSTOMER",
        wallet: {
          create: {
            currency: "KES"
          }
        }
      },
      select: {
        id: true,
        name: true,
        phone: true,
        status: true
      }
    });

    res.status(201).json({
      message: "Registration successful. Awaiting approval.",
      customer: user
    });

  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({
        message: "Phone number already registered"
      });
    }

    console.error("Registration error:", error.message);

    res.status(500).json({
      message: "Registration failed"
    });
  }
});

// CUSTOMER LOGIN
app.post("/api/login", async (req, res) => {
  try {
    const { phone, password } = req.body;

    const user = await prisma.user.findUnique({
      where: { phone }
    });

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({
        message: "Invalid login details"
      });
    }

    if (user.status !== "ACTIVE") {
      return res.status(403).json({
        message: "Account is not active. Await admin approval."
      });
    }

    const token = jwt.sign(
      {
        id: user.id,
        role: user.role
      },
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

  } catch (error) {
    res.status(500).json({
      message: "Login failed"
    });
  }
});

// CUSTOMER PROFILE
app.get("/api/profile", authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        name: true,
        phone: true,
        status: true,
        role: true
      }
    });

    if (!user) {
      return res.status(404).json({
        message: "Customer not found"
      });
    }

    res.json(user);

  } catch {
    res.status(500).json({
      message: "Could not retrieve profile"
    });
  }
});

app.listen(PORT, () => {
  console.log(`WAKUNDU-PAY API running on port ${PORT}`);
});
