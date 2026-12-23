const express = require('express');
const auth = require('../middleware/auth');
const User = require('../models/User');
const {
  normalizeRequestedSkills,
  rankAndFilterMentors,
  VALID_EXPERTISE_LEVELS,
} = require('../services/mentorshipService');

const router = express.Router();

/**
 * POST /api/mentorship/match
 * Rule-based mentorship search using existing User profile skills (0-100 scale)
 * and existing GradNet connections / connectionRequests.
 */
router.post('/match', auth, async (req, res) => {
  try {
    const {
      skills,
      sortBy = 'highest_match',
      roleFilter = 'all',
      expertiseFilter = 'all',
    } = req.body || {};

    const normalizedQuery = normalizeRequestedSkills(skills);
    if (!normalizedQuery.valid) {
      return res.status(400).json({
        success: false,
        message: normalizedQuery.message,
      });
    }

    const validSort = sortBy === 'highest_expertise' ? 'highest_expertise' : 'highest_match';
    const validRoleFilter = ['all', 'student', 'alumni'].includes(roleFilter) ? roleFilter : 'all';
    const validExpertiseFilter =
      expertiseFilter === 'all' || VALID_EXPERTISE_LEVELS.includes(expertiseFilter)
        ? expertiseFilter
        : 'all';

    // Re-fetch current user with connections & connectionRequests for up-to-date connection status
    const currentUser = await User.findById(req.user._id).select(
      '_id role universityName connections connectionRequests'
    );
    if (!currentUser) {
      return res.status(404).json({ success: false, message: 'Authenticated user not found.' });
    }

    // Only eligible active community roles (Students and verified Alumni); never expose passwords or admins
    const candidateUsers = await User.find({
      _id: { $ne: currentUser._id },
      $or: [{ role: 'student' }, { role: 'alumni', isVerified: true }],
    })
      .select(
        'firstName lastName role universityName graduationYear currentPosition currentCompany profileUrl isVerified skills connections connectionRequests'
      )
      .lean();

    const { matches, totalUnfilteredMatches } = rankAndFilterMentors({
      currentUser: currentUser.toObject(),
      candidateUsers,
      requestedSkills: normalizedQuery.skills,
      sortBy: validSort,
      roleFilter: validRoleFilter,
      expertiseFilter: validExpertiseFilter,
    });

    return res.json({
      success: true,
      query: normalizedQuery.skills.map((s) => ({
        inputName: s.inputName,
        canonical: s.canonical,
        requestedLevel: s.requestedLevel,
        minThreshold: s.minThreshold,
      })),
      sortBy: validSort,
      filters: {
        role: validRoleFilter,
        expertise: validExpertiseFilter,
      },
      totalUnfilteredMatches,
      matches,
    });
  } catch (err) {
    console.error('Mentorship matching error:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to search mentorship profiles. Please try again.',
    });
  }
});

module.exports = router;
