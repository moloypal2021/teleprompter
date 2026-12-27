// Renderer-side copies of the lists the UI shows. Kept in sync with src/main/model.js.
export const CATEGORIES = [
  { id: '22', name: 'People & Blogs' },
  { id: '27', name: 'Education' },
  { id: '28', name: 'Science & Technology' },
  { id: '24', name: 'Entertainment' },
  { id: '26', name: 'Howto & Style' },
  { id: '25', name: 'News & Politics' },
  { id: '23', name: 'Comedy' },
  { id: '20', name: 'Gaming' },
  { id: '10', name: 'Music' },
  { id: '19', name: 'Travel & Events' },
  { id: '17', name: 'Sports' },
  { id: '15', name: 'Pets & Animals' },
  { id: '1', name: 'Film & Animation' },
  { id: '2', name: 'Autos & Vehicles' }
]

export const LANGUAGES = [
  ['en', 'English'],
  ['bn', 'Bangla'],
  ['hi', 'Hindi'],
  ['ur', 'Urdu'],
  ['es', 'Spanish'],
  ['ar', 'Arabic'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt', 'Portuguese'],
  ['id', 'Indonesian']
]

export const STATUSES = [
  'Idea',
  'Script ready',
  'Recorded',
  'Ready to upload',
  'Scheduled',
  'Published',
  'Failed'
]

export const PRIVACY = ['public', 'unlisted', 'private']

export const LIMITS = { title: 100, description: 5000, tags: 500 }

export const CHANNEL_COLORS = ['#8ab4ff', '#ff8a8a', '#8affb0', '#ffd28a', '#d08aff', '#8ae8ff']
