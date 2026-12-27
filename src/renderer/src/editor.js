// Video editor: Reading Script and Details tabs, AI Draft panel, thumbnail,
// video file, status and YouTube upload controls.
import { CATEGORIES, LANGUAGES, LIMITS, PRIVACY, STATUSES } from './constants.js'
import { byId, errorMessage, formatSize } from './ui.js'

const SAVE_DELAY_MS = 500
const THUMB_WIDTH = 1280
const THUMB_HEIGHT = 720
const THUMB_MAX_BYTES = 2 * 1024 * 1024

function splitList(value, stripHash = false) {
  const out = []
  for (const raw of String(value).split(/[,\n]/)) {
    let item = raw.trim()
    if (stripHash) item = item.replace(/^#+/, '').trim()
    if (item && !out.includes(item)) out.push(item)
  }
  return out
}

export function createEditor({ api, confirm, form, toast, onChange, onBack, onOpenPrompter, onDeleted }) {
  const els = {
    view: byId('video-view'),
    back: byId('video-back'),
    title: byId('video-title'),
    status: byId('video-status'),
    openPrompter: byId('btn-open-prompter'),
    deleteVideo: byId('btn-delete-video'),
    saveStatus: byId('video-save-status'),
    channelName: byId('video-channel-name'),
    publishResult: byId('video-publish-result'),
    tabs: {
      script: byId('tab-script'),
      details: byId('tab-details'),
      ai: byId('tab-ai')
    },
    panels: {
      script: byId('panel-script'),
      details: byId('panel-details'),
      ai: byId('panel-ai')
    },
    script: byId('video-script'),
    stats: byId('script-stats'),
    detailTitle: byId('detail-title'),
    titleCount: byId('detail-title-count'),
    description: byId('detail-description'),
    descriptionCount: byId('detail-description-count'),
    tags: byId('detail-tags'),
    tagsCount: byId('detail-tags-count'),
    hashtags: byId('detail-hashtags'),
    category: byId('detail-category'),
    privacy: byId('detail-privacy'),
    publishAt: byId('detail-publish-at'),
    language: byId('detail-language'),
    playlist: byId('detail-playlist'),
    kids: byId('detail-kids'),
    thumbImg: byId('thumb-img'),
    thumbEmpty: byId('thumb-empty'),
    thumbInfo: byId('thumb-info'),
    thumbWarning: byId('thumb-warning'),
    pickThumb: byId('btn-pick-thumb'),
    removeThumb: byId('btn-remove-thumb'),
    videoFileInfo: byId('video-file-info'),
    pickFile: byId('btn-pick-file'),
    uploadNow: byId('btn-upload-now'),
    scheduleUpload: byId('btn-schedule-upload'),
    uploadStatus: byId('upload-status'),
    uploadProgress: byId('upload-progress'),
    uploadProgressFill: byId('upload-progress-fill'),
    uploadProgressText: byId('upload-progress-text'),
    aiProvider: byId('ai-provider'),
    aiIdea: byId('ai-idea'),
    aiInstructions: byId('ai-instructions'),
    generate: byId('btn-generate'),
    cancelAi: byId('btn-cancel-ai'),
    aiStatus: byId('ai-status'),
    aiResult: byId('ai-result'),
    regenerate: byId('btn-regenerate'),
    useScript: byId('btn-use-script'),
    saveDraft: byId('btn-save-draft'),
    favorite: byId('btn-favorite'),
    draftList: byId('draft-list')
  }

  let current = null
  let channel = null
  let getData = () => getDataFn?.() ?? null
  let timer = 0
  let pending = false
  let saveChain = Promise.resolve()
  let generating = null
  let currentRequestId = null
  let getDataFn = null
  let busyUpload = false
  let tagsText = ''
  let hashtagsText = ''
  let activeTab = 'script'
  let thumbDataUrl = ''
  let thumbMeta = { width: 0, height: 0, size: 0, name: '' }
  let progress = {}

  // ------------------------------------------------------------ options

  for (const [value, label] of LANGUAGES) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = label
    els.language.append(option)
  }
  for (const item of CATEGORIES) {
    const option = document.createElement('option')
    option.value = item.id
    option.textContent = item.name
    els.category.append(option)
  }
  for (const value of PRIVACY) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = value[0].toUpperCase() + value.slice(1)
    els.privacy.append(option)
  }
  for (const value of STATUSES) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = value
    els.status.append(option)
  }

  // -------------------------------------------------------------- status

  function setSaveStatus(text) {
    els.saveStatus.textContent = text
  }

  function updateStats() {
    const text = els.script.value.trim()
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0
    const minutes = words / 150
    const timeText = words === 0 ? '0 min' : minutes < 1 ? 'under 1 min' : `${Math.round(minutes)} min`
    els.stats.textContent = `${words} words · about ${timeText} to read at 150 words/min`
  }

  function updateCounters() {
    const titleLength = els.detailTitle.value.length
    const descriptionLength = els.description.value.length
    const tagLength = splitList(tagsText).join(',').length
    els.titleCount.textContent = `${titleLength} / ${LIMITS.title}`
    els.descriptionCount.textContent = `${descriptionLength} / ${LIMITS.description}`
    els.tagsCount.textContent = `${tagLength} / ${LIMITS.tags}`
    els.titleCount.classList.toggle('is-over', titleLength > LIMITS.title)
    els.descriptionCount.classList.toggle('is-over', descriptionLength > LIMITS.description)
    els.tagsCount.classList.toggle('is-over', tagLength > LIMITS.tags)
  }

  function renderPublishResult(video) {
    if (!video) {
      els.publishResult.textContent = ''
      return
    }
    const result = video.publishResult ?? {}
    if (result.error) {
      els.publishResult.textContent = `Last error: ${result.error}`
      els.publishResult.classList.add('is-error')
    } else if (result.url) {
      els.publishResult.textContent = `YouTube: ${result.url}`
      els.publishResult.classList.remove('is-error')
    } else {
      els.publishResult.textContent = ''
      els.publishResult.classList.remove('is-error')
    }
  }

  function renderUploadState(video) {
    const value = video ? progress[video.id] : null
    if (!video || value === undefined || value === null) {
      els.uploadProgress.hidden = true
      els.uploadProgressFill.style.width = '0%'
      els.uploadProgressText.textContent = ''
      return
    }
    els.uploadProgress.hidden = false
    const percent = Math.max(0, Math.min(100, Math.round(value)))
    els.uploadProgressFill.style.width = `${percent}%`
    els.uploadProgressText.textContent = `${percent}%`
  }

  // ------------------------------------------------------------ tabs

  function showTab(tab) {
    activeTab = tab
    for (const [name, button] of Object.entries(els.tabs)) {
      button.classList.toggle('is-active', name === tab)
      button.setAttribute('aria-selected', name === tab ? 'true' : 'false')
    }
    for (const [name, panel] of Object.entries(els.panels)) panel.hidden = name !== tab
  }

  for (const [name, button] of Object.entries(els.tabs)) {
    button.addEventListener('click', () => showTab(name))
  }

  // ------------------------------------------------------------ saving

  function cancelPendingSave() {
    if (timer) {
      window.clearTimeout(timer)
      timer = 0
    }
    pending = false
  }

  function buildPatch() {
    return {
      title: els.title.value.trim() ? els.title.value : 'Untitled',
      readingScript: els.script.value,
      status: els.status.value,
      details: {
        title: els.detailTitle.value,
        description: els.description.value,
        tags: splitList(tagsText),
        hashtags: splitList(hashtagsText, true),
        categoryId: els.category.value,
        privacy: els.privacy.value,
        publishAt: fromLocalInput(els.publishAt.value),
        madeForKids: els.kids.checked,
        language: els.language.value,
        playlistId: els.playlist.value.trim()
      }
    }
  }

  async function save() {
    if (timer) {
      window.clearTimeout(timer)
      timer = 0
    }
    pending = false
    if (!current) return
    const id = current.id
    try {
      const data = await api.data.mutate('video:update', { id, patch: buildPatch() })
      if (!current || current.id !== id) return
      current = data.videos.find((video) => video.id === id) ?? current
      channel = data.channels.find((item) => item.id === current.channelId) ?? channel
      setSaveStatus('Saved')
      onChange(data)
    } catch (error) {
      if (current) setSaveStatus(`Not saved: ${errorMessage(error)}`)
    }
  }

  function queueSave() {
    saveChain = saveChain.then(save).catch(() => {})
    return saveChain
  }

  function scheduleSave() {
    if (!current) return
    pending = true
    setSaveStatus('Saving…')
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = 0
      void queueSave()
    }, SAVE_DELAY_MS)
  }

  function flush() {
    if (timer || pending) return queueSave()
    return saveChain
  }

  function onFieldInput() {
    updateCounters()
    updateStats()
    scheduleSave()
  }

  els.title.addEventListener('input', onFieldInput)
  els.script.addEventListener('input', onFieldInput)
  els.detailTitle.addEventListener('input', onFieldInput)
  els.description.addEventListener('input', onFieldInput)
  els.tags.addEventListener('input', () => {
    tagsText = els.tags.value
    onFieldInput()
  })
  els.hashtags.addEventListener('input', () => {
    hashtagsText = els.hashtags.value
    onFieldInput()
  })
  els.category.addEventListener('change', onFieldInput)
  els.privacy.addEventListener('change', onFieldInput)
  els.publishAt.addEventListener('change', onFieldInput)
  els.language.addEventListener('change', onFieldInput)
  els.playlist.addEventListener('input', onFieldInput)
  els.kids.addEventListener('change', onFieldInput)
  els.status.addEventListener('change', () => {
    setSaveStatus('Saving…')
    void queueSave()
  })

  // ---------------------------------------------------------- thumbnail

  function showThumbWarning() {
    const warnings = []
    if (thumbMeta.width && (thumbMeta.width !== THUMB_WIDTH || thumbMeta.height !== THUMB_HEIGHT)) {
      warnings.push(`The image is ${thumbMeta.width}×${thumbMeta.height}. YouTube recommends 1280×720.`)
    }
    if (thumbMeta.size > THUMB_MAX_BYTES) {
      warnings.push(`The image is ${formatSize(thumbMeta.size)}. YouTube allows 2 MB for thumbnails.`)
    }
    els.thumbWarning.textContent = warnings.join(' ')
    els.thumbWarning.hidden = warnings.length === 0
  }

  function renderThumb() {
    const path = current?.thumbnailPath ?? ''
    if (!path || !thumbDataUrl) {
      els.thumbImg.hidden = true
      els.thumbImg.removeAttribute('src')
      els.thumbEmpty.hidden = false
      els.thumbInfo.textContent = path ? 'The image file was not found.' : ''
      els.thumbWarning.hidden = true
      return
    }
    els.thumbImg.src = thumbDataUrl
    els.thumbImg.hidden = false
    els.thumbEmpty.hidden = true
    els.thumbInfo.textContent = `${thumbMeta.name || path.split(/[\\/]/).pop()}${thumbMeta.width ? ` · ${thumbMeta.width}×${thumbMeta.height}` : ''}${thumbMeta.size ? ` · ${formatSize(thumbMeta.size)}` : ''}`
    showThumbWarning()
  }

  function loadThumbImage(src, meta) {
    thumbDataUrl = src
    thumbMeta = meta
    if (!src) {
      renderThumb()
      return
    }
    const probe = new Image()
    probe.onload = () => {
      if (thumbDataUrl !== src) return
      thumbMeta = { ...thumbMeta, width: probe.naturalWidth, height: probe.naturalHeight }
      renderThumb()
    }
    probe.onerror = () => renderThumb()
    probe.src = src
  }

  function refreshThumbFromDisk() {
    const path = current?.thumbnailPath ?? ''
    if (!path) {
      loadThumbImage('', { width: 0, height: 0, size: 0, name: '' })
      return
    }
    const id = current.id
    void api.files.readImage(path).then((info) => {
      if (!current || current.id !== id) return
      if (!info) {
        loadThumbImage('', thumbMeta)
        return
      }
      loadThumbImage(info.dataUrl, { width: 0, height: 0, size: info.size, name: info.name })
    })
  }

  els.pickThumb.addEventListener('click', () => {
    void (async () => {
      if (!current) return
      try {
        const info = await api.files.pickImage()
        if (!info) return
        loadThumbImage(info.dataUrl, { width: 0, height: 0, size: info.size, name: info.name })
        await api.data.mutate('video:update', { id: current.id, patch: { thumbnailPath: info.path } })
        if (!current) return
        current.thumbnailPath = info.path
        renderThumb()
      } catch (error) {
        toast(errorMessage(error))
      }
    })()
  })

  els.removeThumb.addEventListener('click', () => {
    void (async () => {
      if (!current) return
      try {
        await api.data.mutate('video:update', { id: current.id, patch: { thumbnailPath: '' } })
        if (!current) return
        current.thumbnailPath = ''
        loadThumbImage('', { width: 0, height: 0, size: 0, name: '' })
      } catch (error) {
        toast(errorMessage(error))
      }
    })()
  })

  // --------------------------------------------------------- video file

  function renderVideoFile() {
    const path = current?.videoFilePath ?? ''
    if (!path) {
      els.videoFileInfo.textContent = 'No video file chosen.'
      return
    }
    const name = path.split(/[\\/]/).pop()
    els.videoFileInfo.textContent = name
    void api.files.check(path).then((info) => {
      if (!current || current.videoFilePath !== path) return
      els.videoFileInfo.textContent = info.exists
        ? `${name} · ${formatSize(info.size)}`
        : `${name} · file not found`
    })
  }

  els.pickFile.addEventListener('click', () => {
    void (async () => {
      if (!current) return
      try {
        const info = await api.files.pickVideo()
        if (!info) return
        await api.data.mutate('video:update', { id: current.id, patch: { videoFilePath: info.path } })
        if (!current) return
        current.videoFilePath = info.path
        renderVideoFile()
      } catch (error) {
        toast(errorMessage(error))
      }
    })()
  })

  // ------------------------------------------------------------ AI panel

  function renderProviders() {
    const data = getData()
    const providers = data?.settings.aiProviders ?? []
    const previous = els.aiProvider.value
    els.aiProvider.replaceChildren()
    for (const provider of providers) {
      const option = document.createElement('option')
      option.value = provider.id
      option.textContent = `${provider.name}${provider.type === 'cli' ? ' (CLI)' : ` · ${provider.model || provider.type}`}`
      els.aiProvider.append(option)
    }
    if (!providers.length) {
      const option = document.createElement('option')
      option.value = ''
      option.textContent = 'No provider — add one in Settings → AI Providers'
      els.aiProvider.append(option)
    }
    const preferred = data?.settings.defaultProviderId
    if (previous && providers.some((provider) => provider.id === previous)) els.aiProvider.value = previous
    else if (preferred && providers.some((provider) => provider.id === preferred)) els.aiProvider.value = preferred
  }

  function renderDrafts() {
    const drafts = current?.aiDrafts ?? []
    els.draftList.replaceChildren()
    if (!drafts.length) {
      const empty = document.createElement('p')
      empty.className = 'muted small'
      empty.textContent = 'No saved drafts yet.'
      els.draftList.append(empty)
      return
    }
    for (const draft of [...drafts].reverse()) {
      const row = document.createElement('div')
      row.className = 'draft'
      const text = document.createElement('p')
      text.className = 'draft__text'
      text.textContent = draft.text.length > 240 ? `${draft.text.slice(0, 240)}…` : draft.text
      const actions = document.createElement('div')
      actions.className = 'row'
      const useButton = document.createElement('button')
      useButton.type = 'button'
      useButton.className = 'btn btn--small'
      useButton.textContent = 'Open in draft box'
      useButton.addEventListener('click', () => {
        els.aiResult.value = draft.text
        showTab('ai')
      })
      const deleteButton = document.createElement('button')
      deleteButton.type = 'button'
      deleteButton.className = 'btn btn--small btn--danger'
      deleteButton.textContent = 'Delete'
      deleteButton.addEventListener('click', () => {
        void (async () => {
          if (!current) return
          const next = (current.aiDrafts ?? []).filter((item) => item.id !== draft.id)
          try {
            const data = await api.data.mutate('video:update', { id: current.id, patch: { aiDrafts: next } })
            current = data.videos.find((video) => video.id === current.id) ?? current
            onChange(data)
            renderDrafts()
          } catch (error) {
            toast(errorMessage(error))
          }
        })()
      })
      actions.append(useButton, deleteButton)
      row.append(text, actions)
      els.draftList.append(row)
    }
  }

  function setAiBusy(busy) {
    els.generate.disabled = busy
    els.regenerate.disabled = busy
    els.cancelAi.hidden = !busy
  }

  async function generate() {
    if (generating || !current) return
    const providerId = els.aiProvider.value
    if (!providerId) {
      els.aiStatus.textContent = 'Add an AI provider in Settings → AI Providers first.'
      return
    }
    const idea = els.aiIdea.value.trim()
    if (!idea) {
      els.aiStatus.textContent = 'Type an idea or topic first.'
      els.aiIdea.focus()
      return
    }
    await flush()
    const requestId = crypto.randomUUID()
    currentRequestId = requestId
    generating = requestId
    setAiBusy(true)
    els.aiStatus.textContent = 'Generating…'
    try {
      const result = await api.ai.generate({
        requestId,
        providerId,
        videoId: current.id,
        idea,
        instructions: els.aiInstructions.value
      })
      if (generating !== requestId) return
      els.aiResult.value = result.text
      els.aiStatus.textContent = 'Draft ready. Edit it, then use it or save it.'
    } catch (error) {
      if (generating !== requestId && /cancelled/i.test(errorMessage(error))) return
      els.aiStatus.textContent = errorMessage(error, 'Generation failed.')
    } finally {
      if (generating === requestId) {
        generating = null
        currentRequestId = null
        setAiBusy(false)
      }
    }
  }

  els.generate.addEventListener('click', () => void generate())
  els.regenerate.addEventListener('click', () => void generate())
  els.cancelAi.addEventListener('click', () => {
    if (currentRequestId) void api.ai.cancel(currentRequestId)
  })

  els.useScript.addEventListener('click', () => {
    void (async () => {
      if (!current) return
      const text = els.aiResult.value.trim()
      if (!text) {
        els.aiStatus.textContent = 'There is no draft text to use.'
        return
      }
      const ok = await confirm({
        title: 'Use as reading script?',
        message: 'This replaces the current Reading Script of this video.',
        confirmLabel: 'Use draft'
      })
      if (!ok) return
      els.script.value = text
      updateStats()
      await queueSave()
      showTab('script')
    })()
  })

  els.saveDraft.addEventListener('click', () => {
    void (async () => {
      if (!current) return
      const text = els.aiResult.value.trim()
      if (!text) {
        els.aiStatus.textContent = 'There is no draft text to save.'
        return
      }
      const draft = {
        id: crypto.randomUUID(),
        text,
        providerId: els.aiProvider.value,
        idea: els.aiIdea.value.trim(),
        createdAt: new Date().toISOString()
      }
      const next = [...(current.aiDrafts ?? []), draft]
      try {
        const data = await api.data.mutate('video:update', { id: current.id, patch: { aiDrafts: next } })
        current = data.videos.find((video) => video.id === current.id) ?? current
        onChange(data)
        renderDrafts()
        els.aiStatus.textContent = 'Draft saved.'
      } catch (error) {
        els.aiStatus.textContent = errorMessage(error)
      }
    })()
  })

  els.favorite.addEventListener('click', () => {
    void (async () => {
      if (!current) return
      const text = els.aiResult.value.trim()
      if (!text) {
        els.aiStatus.textContent = 'There is no draft text to favorite.'
        return
      }
      const values = await form({
        title: 'Favorite script',
        message: 'Save this script to Liked Scripts.',
        fields: [
          {
            name: 'title',
            label: 'Title',
            value: els.aiIdea.value.trim() || current.title,
            required: true
          }
        ],
        confirmLabel: 'Save'
      })
      if (!values) return
      try {
        const data = await api.data.mutate('liked:add', {
          title: values.title.trim() || 'Untitled',
          text,
          channelId: current.channelId
        })
        onChange(data)
        toast('Saved to Liked Scripts.')
      } catch (error) {
        els.aiStatus.textContent = errorMessage(error)
      }
    })()
  })

  // -------------------------------------------------------------- upload

  function uploadError(message) {
    els.uploadStatus.textContent = message
    els.uploadStatus.classList.add('is-error')
  }

  function uploadInfo(message) {
    els.uploadStatus.textContent = message
    els.uploadStatus.classList.remove('is-error')
  }

  function validateForUpload(video, publishAt) {
    const details = video.details
    const title = (details.title || '').trim()
    if (!title) return { error: 'Add a YouTube title in the Details tab.', tab: 'details' }
    if (title.length > LIMITS.title) return { error: 'The title must be 100 characters or less.', tab: 'details' }
    if (details.description.length > LIMITS.description) {
      return { error: 'The description must be 5000 characters or less.', tab: 'details' }
    }
    if (details.tags.join(',').length > LIMITS.tags) {
      return { error: 'The tags must be 500 characters or less in total.', tab: 'details' }
    }
    if (!video.videoFilePath) return { error: 'Choose the recorded video file first.', tab: 'details' }
    if (publishAt !== null) {
      if (!publishAt) return { error: 'Set the schedule publish time in Details first.', tab: 'details' }
      const when = new Date(publishAt)
      if (Number.isNaN(when.getTime())) return { error: 'Enter a valid schedule date and time.', tab: 'details' }
      if (when.getTime() <= Date.now()) {
        return { error: 'The schedule time must be in the future.', tab: 'details' }
      }
    }
    return null
  }

  async function startUpload(schedule) {
    if (busyUpload || !current) return
    await flush()
    const data = getData()
    const video = data?.videos.find((item) => item.id === current.id)
    if (!video) return
    const publishAt = schedule
      ? video.details.publishAt
        ? new Date(video.details.publishAt).toISOString()
        : ''
      : null
    const problem = validateForUpload(video, publishAt)
    if (problem) {
      uploadError(problem.error)
      showTab(problem.tab)
      return
    }
    const check = await api.files.check(video.videoFilePath)
    if (!check.exists) {
      uploadError('The video file was not found. Choose it again.')
      return
    }

    busyUpload = true
    els.uploadNow.disabled = true
    els.scheduleUpload.disabled = true
    uploadInfo('Uploading…')
    progress[video.id] = 0
    renderUploadState(video)
    try {
      let result = await api.youtube.upload({ videoId: video.id, publishAt: publishAt || null })
      if (result && result.needsConfirm) {
        progress[video.id] = null
        renderUploadState(video)
        const ok = await confirm({
          title: 'Upload again?',
          message: `This video was already uploaded to YouTube (${result.url}). Upload it again as a new YouTube video?`,
          confirmLabel: 'Upload again'
        })
        if (!ok) {
          uploadInfo('Upload cancelled. The video was not uploaded again.')
          return
        }
        uploadInfo('Uploading…')
        progress[video.id] = 0
        renderUploadState(video)
        result = await api.youtube.upload({ videoId: video.id, publishAt: publishAt || null, confirmed: true })
      }
      delete progress[video.id]
      onChange(result.data)
      const updated = result.data.videos.find((item) => item.id === video.id)
      current = updated ?? current
      if (updated) {
        els.status.value = updated.status
        renderPublishResult(updated)
        renderUploadState(updated)
      }
      els.uploadProgress.hidden = false
      els.uploadProgressFill.style.width = '100%'
      els.uploadProgressText.textContent = '100%'
      uploadInfo(
        `${updated?.status === 'Scheduled' ? 'Scheduled' : 'Uploaded'}: ${result.url}${result.warning ? ` (${result.warning.trim()})` : ''}`
      )
      toast(updated?.status === 'Scheduled' ? 'Upload scheduled on YouTube.' : 'Uploaded to YouTube.')
    } catch (error) {
      const message = errorMessage(error, 'Upload failed.')
      uploadError(message)
      progress[video.id] = null
      renderUploadState(video)
      try {
        const fresh = await api.data.get()
        onChange(fresh)
        const updated = fresh.videos.find((item) => item.id === video.id)
        if (updated) {
          current = updated
          els.status.value = updated.status
          renderPublishResult(updated)
        }
      } catch {
        // The vault may have locked while the upload failed.
      }
    } finally {
      busyUpload = false
      els.uploadNow.disabled = false
      els.scheduleUpload.disabled = false
    }
  }

  els.uploadNow.addEventListener('click', () => void startUpload(false))
  els.scheduleUpload.addEventListener('click', () => void startUpload(true))

  api.youtube.onProgress(({ videoId, percent }) => {
    progress[videoId] = percent
    if (current && current.id === videoId) renderUploadState(current)
  })

  // ---------------------------------------------------------- open/close

  function load(video, channelRecord, data) {
    cancelPendingSave()
    if (generating) {
      void api.ai.cancel(generating)
      generating = null
      currentRequestId = null
      setAiBusy(false)
    }
    current = video
    channel = channelRecord
    if (data) getDataFn = () => data
    if (!video) return

    tagsText = video.details.tags.join(', ')
    hashtagsText = video.details.hashtags.join(', ')

    els.title.value = video.title
    els.status.value = video.status
    els.channelName.textContent = channelRecord ? `Channel: ${channelRecord.name}` : ''
    els.script.value = video.readingScript
    els.detailTitle.value = video.details.title
    els.description.value = video.details.description
    els.tags.value = tagsText
    els.hashtags.value = hashtagsText
    els.category.value = video.details.categoryId
    els.privacy.value = video.details.privacy
    els.publishAt.value = video.details.publishAt ? toLocalInput(video.details.publishAt) : ''
    els.language.value = video.details.language
    els.playlist.value = video.details.playlistId
    els.kids.checked = video.details.madeForKids
    els.aiResult.value = ''
    els.aiStatus.textContent = ''
    els.uploadStatus.textContent = ''
    els.uploadStatus.classList.remove('is-error')
    els.aiIdea.value = ''
    els.aiInstructions.value = ''
    delete progress[video.id]

    setSaveStatus('')
    updateStats()
    updateCounters()
    renderPublishResult(video)
    renderUploadState(video)
    renderProviders()
    renderDrafts()
    refreshThumbFromDisk()
    renderVideoFile()
    showTab('script')
  }

  function toLocalInput(iso) {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return ''
    const pad = (value) => String(value).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
  }

  function fromLocalInput(value) {
    if (!value) return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }

  function unload() {
    cancelPendingSave()
    current = null
    channel = null
  }

  function refreshOptions() {
    renderProviders()
  }

  function setData(data) {
    getDataFn = () => data
    if (!current) return
    const updated = data.videos.find((video) => video.id === current.id)
    if (updated && current) {
      // Keep unsaved edits: only mirror fields that other pages change.
      current.aiDrafts = updated.aiDrafts
      const channelRecord = data.channels.find((item) => item.id === updated.channelId)
      channel = channelRecord ?? channel
      els.channelName.textContent = channel ? `Channel: ${channel.name}` : ''
    }
    renderProviders()
  }

  function focusTitle() {
    els.title.focus()
    els.title.select()
  }

  els.back.addEventListener('click', () => {
    void (async () => {
      await flush()
      onBack()
    })()
  })

  els.deleteVideo.addEventListener('click', () => {
    void (async () => {
      if (!current) return
      const target = current
      const ok = await confirm({
        title: 'Delete video?',
        message: `“${target.title}” will be deleted. This cannot be undone.`,
        confirmLabel: 'Delete'
      })
      if (!ok) return
      cancelPendingSave()
      try {
        const data = await api.data.mutate('video:delete', { id: target.id })
        unload()
        onDeleted(data)
      } catch (error) {
        toast(errorMessage(error))
      }
    })()
  })

  els.openPrompter.addEventListener('click', () => {
    void (async () => {
      if (!current) return
      await flush()
      onOpenPrompter(current.id)
    })()
  })

  // ------------------------------------------------------- keyboard focus

  els.view.addEventListener('keydown', (event) => {
    // Keep the prompter shortcuts away while typing in the editor.
    event.stopPropagation()
  })

  return { load, unload, flush, setData, refreshOptions, showTab, focusTitle, fromLocalInput }
}
