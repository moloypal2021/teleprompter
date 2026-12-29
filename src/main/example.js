// Example data file used to show the import/export structure. Any AI model can
// read this file and produce a JSON file in the same shape for import.
export function buildExampleData() {
  const channelId = '11111111-1111-1111-1111-111111111111'
  return {
    _instructions:
      'Teleprompter data import file. Fill in channels and videos. ' +
      'Generate a new UUID for each channel id and use that same value in video.channelId. ' +
      'readingScript is the teleprompter text. details holds YouTube metadata. ' +
      'Statuses: Idea, Script ready, Recorded, Ready to upload, Scheduled, Published, Failed. ' +
      'Privacy: public, unlisted, private. Categories are YouTube category ids (22 People & Blogs, 27 Education, 28 Science & Technology, 24 Entertainment, 26 Howto & Style). ' +
      'Languages: en English, bn Bangla, hi Hindi, ur Urdu, es Spanish, ar Arabic, fr French, de German, pt Portuguese, id Indonesian.',
    channels: [
      {
        id: channelId,
        name: 'My Channel',
        color: '#8ab4ff',
        language: 'en',
        categoryId: '22',
        privacy: 'private',
        aiStylePrompt: ''
      }
    ],
    videos: [
      {
        channelId,
        title: 'My Video',
        notes: '',
        readingScript: 'Write the spoken reading script here.',
        details: {
          title: 'YouTube Title',
          description: 'YouTube description',
          tags: ['tag1', 'tag2'],
          hashtags: ['#tag'],
          categoryId: '22',
          privacy: 'private',
          publishAt: null,
          madeForKids: false,
          language: 'en',
          playlistId: ''
        },
        status: 'Script ready'
      }
    ],
    likedScripts: [
      { title: 'Liked title', text: 'Liked script text', channelId }
    ],
    publishLog: []
  }
}
