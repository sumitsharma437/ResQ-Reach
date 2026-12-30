const User = require('../models/User');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { validationResult } = require('express-validator');
const { randomBytes } = require('node:crypto');
const { isLocalTestRequest } = require('../services/localTestAccounts');

const viewProfile = (user) => {
  const { password, localTestAccount, ...profile } = user.toObject();
  return { ...profile, id: user.id, sharedTestAccount: Boolean(localTestAccount) };
};

// Register new user
exports.register = async (req, res) => {
  try {
    // Check for validation errors
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array().map(({ path, msg }) => ({ field: path, message: msg }))
      });
    }

    const {
      email,
      phone,
      name,
      middleName,
      dateOfBirth,
      password,
      role,
      location,
      medicalInfo,
      emergencyContacts
    } = req.body;

    if (role && role !== 'Public') {
      return res.status(403).json({
        success: false,
        message: 'Staff roles can only be assigned by an authorized administrator.',
      });
    }
    if (!email && !phone) {
      return res.status(400).json({ success: false, message: 'An email address or phone number is required.' });
    }
    if (!password) {
      return res.status(400).json({ success: false, message: 'A password is required.' });
    }
    if (!process.env.JWT_SECRET) {
      return res.status(503).json({ success: false, message: 'Authentication is unavailable.' });
    }

    // Check if user already exists
    const existingUser = await User.findOne({
      $or: [
        { email: email || null },
        { phone: phone || null }
      ].filter(condition => Object.values(condition)[0] !== null)
    });

    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User with this email or phone already exists'
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    // Create new user
    const newUser = new User({
      email,
      phone,
      name,
      middleName,
      dateOfBirth,
      password: hashedPassword,
      role: 'Public',
      location: {
        street: location?.street,
        village_city: location?.village_city,
        district: location?.district,
        state: location?.state,
        pincode: location?.pincode
      },
      medicalInfo: {
        disabilities: {
          visualImpairment: medicalInfo?.disabilities?.visualImpairment || false,
          hearingImpairment: medicalInfo?.disabilities?.hearingImpairment || false,
          physicalDisability: medicalInfo?.disabilities?.physicalDisability || false,
          speechImpairment: medicalInfo?.disabilities?.speechImpairment || false,
          cognitiveDisability: medicalInfo?.disabilities?.cognitiveDisability || false,
          multipleDisabilities: medicalInfo?.disabilities?.multipleDisabilities || false
        },
        pregnancyNursingStatus: medicalInfo?.pregnancyNursingStatus || false,
        chronicHealthConditions: medicalInfo?.chronicHealthConditions
      },
      emergencyContacts: {
        primary: {
          name: emergencyContacts?.primary?.name,
          phone: emergencyContacts?.primary?.phone,
          relationship: emergencyContacts?.primary?.relationship
        },
        secondary: {
          name: emergencyContacts?.secondary?.name,
          phone: emergencyContacts?.secondary?.phone,
          relationship: emergencyContacts?.secondary?.relationship
        },
        medical: {
          name: emergencyContacts?.medical?.name,
          phone: emergencyContacts?.medical?.phone,
          hospital: emergencyContacts?.medical?.hospital
        }
      }
    });

    await newUser.save();

    // Generate JWT token
    const token = jwt.sign(
      { 
        userId: newUser._id,
        role: newUser.role 
      },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      user: viewProfile(newUser),
      token
    });

  } catch (error) {
    console.error('Registration error:', error.name);
    res.status(500).json({
      success: false,
      message: 'Server error during registration'
    });
  }
};

const loginStaff = async (req, res, expectedRole, identifierField) => {
  try {
    const staffId = typeof req.body?.[identifierField] === 'string'
      ? req.body[identifierField].trim()
      : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!staffId || staffId.length > 80 || !password || password.length > 256) {
      return res.status(400).json({ success: false, message: 'Staff ID and password are required.' });
    }
    const user = await User.findOne({ staffId, role: expectedRole, isGuest: false }).select('+localTestAccount');
    if (!user?.password || (user.localTestAccount && !isLocalTestRequest(req)) || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ success: false, message: 'Invalid staff credentials.' });
    }
    if (!process.env.JWT_SECRET) {
      return res.status(503).json({ success: false, message: 'Authentication is unavailable until JWT_SECRET is configured.' });
    }

    const token = jwt.sign({
      userId: user._id,
      role: user.role,
      ...(user.localTestAccount ? { localTest: true } : {}),
    }, process.env.JWT_SECRET, { expiresIn: user.localTestAccount ? '8h' : '7d' });

    return res.json({
      success: true,
      message: 'Staff login successful.',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        staffId: user.staffId,
        assignedCenter: user.assignedCenter,
        responderProfile: user.responderProfile,
      },
    });
  } catch (error) {
    console.error('Staff login error:', error.name);
    return res.status(500).json({ success: false, message: 'Server error during staff login.' });
  }
};

exports.governmentLogin = (req, res) => loginStaff(req, res, 'Government', 'employeeId');
exports.rescueCenterLogin = (req, res) => loginStaff(req, res, 'Relief_Staff', 'centerId');

// Register guest user (quick emergency access)
exports.registerGuest = async (req, res) => {
  try {
    const { name, phone, location, medicalInfo, emergencyContacts } = req.body;

    // Generate unique guest ID
    if (!process.env.JWT_SECRET) {
      return res.status(503).json({ success: false, message: 'Authentication is unavailable.' });
    }
    const guestId = `guest_${randomBytes(24).toString('base64url')}`;

    const guestUser = new User({
      name: name || 'Guest User',
      phone,
      isGuest: true,
      guestId,
      role: 'Public',
      location: location || {},
      medicalInfo: medicalInfo || {},
      emergencyContacts: emergencyContacts || {}
    });

    await guestUser.save();

    // Generate JWT token
    const token = jwt.sign(
      { 
        userId: guestUser._id,
        role: guestUser.role,
        isGuest: true
      },
      process.env.JWT_SECRET,
      { expiresIn: '24h' } // Shorter expiry for guest users
    );

    res.status(201).json({
      success: true,
      message: 'Guest user registered successfully',
      user: {
        id: guestUser._id,
        name: guestUser.name,
        phone: guestUser.phone,
        guestId: guestUser.guestId,
        isGuest: true
      },
      token
    });

  } catch (error) {
    console.error('Guest registration error:', error.name);
    res.status(500).json({
      success: false,
      message: 'Server error during guest registration'
    });
  }
};

// Login user
exports.login = async (req, res) => {
  try {
    const { email, phone, password, guestId } = req.body;

    let user;

    // Guest login
    if (guestId) {
      user = await User.findOne({ guestId, isGuest: true });
      if (!user) {
        return res.status(400).json({
          success: false,
          message: 'Invalid guest ID'
        });
      }
    } else {
      // Regular login
      user = await User.findOne({
        $or: [{ email }, { phone }].filter((entry) => Object.values(entry)[0]),
        isGuest: false,
        role: 'Public',
      }).select('+localTestAccount');

      if (!user?.password || !password || (user.localTestAccount && !isLocalTestRequest(req))) {
        return res.status(400).json({
          success: false,
          message: 'Invalid credentials'
        });
      }

      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (!isPasswordValid) {
        return res.status(400).json({
          success: false,
          message: 'Invalid credentials'
        });
      }
    }

    // Generate JWT token
    const token = jwt.sign(
      { 
        userId: user._id,
        role: user.role,
        isGuest: user.isGuest,
        ...(user.localTestAccount ? { localTest: true } : {}),
      },
      process.env.JWT_SECRET,
      { expiresIn: user.localTestAccount ? '8h' : (user.isGuest ? '24h' : '7d') }
    );

    res.json({
      success: true,
      message: 'Login successful',
      user: viewProfile(user),
      token
    });

  } catch (error) {
    console.error('Login error:', error.name);
    res.status(500).json({
      success: false,
      message: 'Server error during login'
    });
  }
};

// Get user profile
exports.getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('-password +localTestAccount');
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      user: viewProfile(user)
    });

  } catch (error) {
    console.error('Get profile error:', error.name);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

// Update user profile
exports.updateProfile = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array().map(({ path, msg }) => ({ field: path, message: msg }))
      });
    }

    const keys = ['name', 'middleName', 'dateOfBirth', 'email', 'phone', 'location', 'medicalInfo', 'emergencyContacts'];
    const updateData = Object.fromEntries(keys.filter((key) => Object.hasOwn(req.body, key))
      .map((key) => [key, req.body[key]]));

    const user = await User.findById(req.user._id).select('+localTestAccount');
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const changedIdentifiers = ['email', 'phone'].filter((key) => Object.hasOwn(updateData, key)
      && (updateData[key] || '') !== (user[key] || ''));
    if (changedIdentifiers.length) {
      if (user.localTestAccount) {
        return res.status(403).json({ success: false, message: 'Sign-in contact details are fixed for the shared test account.' });
      }
      const password = req.body.currentPassword;
      if (typeof password !== 'string' || !password || password.length > 256 || !user.password
        || !await bcrypt.compare(password, user.password)) {
        return res.status(403).json({ success: false, message: 'Enter your current password to change your email or phone number.' });
      }
      if (!updateData.phone && changedIdentifiers.includes('phone')) {
        if (!(updateData.email || user.email)) {
          return res.status(400).json({ success: false, message: 'Keep at least one sign-in contact.' });
        }
        updateData.phone = undefined;
      }
    }
    for (const key of ['email', 'phone']) {
      if (!changedIdentifiers.includes(key)) delete updateData[key];
    }
    user.set(updateData);
    if (updateData.dateOfBirth === null) user.age = undefined;
    await user.save();

    res.json({
      success: true,
      message: 'Profile updated successfully',
      user: viewProfile(user),
    });

  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'That email or phone number is already in use.' });
    }
    if (error.name === 'ValidationError' || error.name === 'CastError') {
      return res.status(400).json({ success: false, message: 'Check the format of your profile details and try again.' });
    }
    console.error('Update profile error:', error.name);
    res.status(500).json({
      success: false,
      message: 'Server error during profile update'
    });
  }
};

// Update emergency contacts
exports.updateEmergencyContacts = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { emergencyContacts } = req.body;

    const user = await User.findByIdAndUpdate(
      userId,
      { emergencyContacts },
      { new: true, runValidators: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      message: 'Emergency contacts updated successfully',
      emergencyContacts: user.emergencyContacts
    });

  } catch (error) {
    console.error('Update emergency contacts error:', error.name);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

// Update medical information
exports.updateMedicalInfo = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { medicalInfo } = req.body;

    const user = await User.findByIdAndUpdate(
      userId,
      { medicalInfo },
      { new: true, runValidators: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      message: 'Medical information updated successfully',
      medicalInfo: user.medicalInfo
    });

  } catch (error) {
    console.error('Update medical info error:', error.name);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

// Get users by location (for emergency responders)
exports.getUsersByLocation = async (req, res) => {
  try {
    // Check if user has permission to view this data
    if (req.user.role !== 'Government' || req.user.operationalRegion) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    const { district, state, pincode } = req.query;
    
    const query = {};
    if (district) query['location.district'] = new RegExp(district, 'i');
    if (state) query['location.state'] = new RegExp(state, 'i');
    if (pincode) query['location.pincode'] = pincode;

    const users = await User.find(query)
      .select('name phone location medicalInfo emergencyContacts age')
      .limit(100); // Limit for performance

    res.json({
      success: true,
      users,
      count: users.length
    });

  } catch (error) {
    console.error('Get users by location error:', error.name);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

// Get users with special medical needs (for emergency planning)
exports.getUsersWithSpecialNeeds = async (req, res) => {
  try {
    // Check permissions
    if (req.user.role !== 'Government' || req.user.operationalRegion) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    const users = await User.find({
      $or: [
        { 'medicalInfo.disabilities.visualImpairment': true },
        { 'medicalInfo.disabilities.hearingImpairment': true },
        { 'medicalInfo.disabilities.physicalDisability': true },
        { 'medicalInfo.disabilities.speechImpairment': true },
        { 'medicalInfo.disabilities.cognitiveDisability': true },
        { 'medicalInfo.disabilities.multipleDisabilities': true },
        { 'medicalInfo.pregnancyNursingStatus': true },
        { 'medicalInfo.chronicHealthConditions': { $exists: true, $ne: '' } }
      ]
    })
    .select('name phone location medicalInfo emergencyContacts age')
    .limit(200);

    res.json({
      success: true,
      users,
      count: users.length
    });

  } catch (error) {
    console.error('Get users with special needs error:', error.name);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

module.exports = exports;
