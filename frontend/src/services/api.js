// Authentication uses a same-origin cookie. Vercel proxies this path to Render
// through frontend/vercel.json, so the browser always communicates with Vercel.
const API_BASE = '/api';

export function getApiUrl(path) {
  return `${API_BASE}${path}`;
}

export class ApiError extends Error {
  constructor(message, status = 0, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function parseErrorResponse(response) {
  let detail = `Request failed with status ${response.status}`;
  try {
    const data = await response.json();
    if (typeof data?.detail === 'string') {
      detail = data.detail;
    } else if (typeof data?.message === 'string') {
      detail = data.message;
    }
  } catch {
    // Keep default message if body is not JSON
  }
  return new ApiError(detail, response.status);
}

async function requestJson(path, options = {}) {
  let response;
  try {
    response = await fetch(getApiUrl(path), {
      credentials: 'include',
      ...options,
    });
  } catch {
    throw new ApiError(
      'Unable to reach the Elvar backend. Please ensure the FastAPI server is running.',
      0,
      'NETWORK_ERROR'
    );
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return response.json();
}

export function getHealth() {
  return requestJson('/health');
}

export function listSessions() {
  return requestJson('/sessions');
}

export function getProcessStatus(sessionId) {
  return requestJson(`/process/${encodeURIComponent(sessionId)}/status`);
}

export function getProcessResults(sessionId) {
  return requestJson(`/process/${encodeURIComponent(sessionId)}/results`);
}

export function processYoutubeUrl(youtubeUrl, language = 'english') {
  const formData = new FormData();
  formData.append('youtube_url', youtubeUrl);
  formData.append('language', language);

  return requestJson('/process', {
    method: 'POST',
    body: formData,
  });
}

export function uploadVideoFile(file, language = 'english', onUploadProgress) {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('language', language);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', getApiUrl('/process'));
    xhr.withCredentials = true;

    if (xhr.upload && typeof onUploadProgress === 'function') {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onUploadProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new ApiError('Invalid JSON response from server.', xhr.status));
        }
      } else {
        let detail = `Upload failed with status ${xhr.status}`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (typeof parsed?.detail === 'string') {
            detail = parsed.detail;
          }
        } catch {
          // ignore
        }
        reject(new ApiError(detail, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(
        new ApiError(
          'Network error while uploading file. Check that the backend is running.',
          0,
          'NETWORK_ERROR'
        )
      );
    };

    xhr.send(formData);
  });
}

export function askQuestion(sessionId, question) {
  return requestJson(`/chat/${encodeURIComponent(sessionId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ question }),
  });
}

export function getChatHistory(sessionId) {
  return requestJson(`/chat/${encodeURIComponent(sessionId)}/history`);
}

export function deleteChatHistory(sessionId) {
  return requestJson(`/chat/${encodeURIComponent(sessionId)}/history`, {
    method: 'DELETE',
  });
}

export function getAuthProviders() {
  return requestJson('/auth/providers');
}

export function getCurrentUser() {
  return requestJson('/auth/me');
}

export function registerUser({ name, email, password }) {
  return requestJson('/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
}

export function loginUser({ email, password }) {
  return requestJson('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
}

export function logoutUser() {
  return requestJson('/auth/logout', {
    method: 'POST',
  });
}
