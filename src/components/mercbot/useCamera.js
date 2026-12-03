import { onScopeDispose, ref, watch } from "vue";

// Taking a photo inside the page (D-230). A phone's own camera app takes the page to the background, and Android may
// close it there (or the page's connection drops and it starts again): the page came back on the loading screen and the
// photo never arrived. Here the camera's view is in the page, so the page never leaves the screen. The camera is on only
// while its view shows; the photo is a JPEG at the camera's own size, named for when it was taken.

const NO_CAMERA = "This browser can't use a camera here. Attach a photo you've already taken instead.";
const NOT_ALLOWED = "Mercbot isn't allowed to use your camera. Allow it in your browser's settings for this site, then try again.";
const NOT_STARTED = "Your camera couldn't be started. Try again, or attach a photo you've already taken.";
const NOT_READY = "The camera isn't showing anything yet. Try again in a moment.";
const NOT_TAKEN = "That photo couldn't be taken. Try again.";

const two = (value) => String(value).padStart(2, "0");
/** A photo's name, from when it was taken: "Photo 2026-12-03 at 16.57.42.jpg". */
export function photoName(at) {
  return `Photo ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} at ${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}.jpg`;
}

/**
 * The camera's view and its photo: `open` shows the view and starts the back camera, `flip` turns to the other one,
 * `take` gives the photo (a File) and turns the camera off, `close` turns it off. `problem` says why it couldn't;
 * `failed` is whether the camera refused to start, which starting it again may mend (a browser with none can't).
 * `video` is the view's <video> element.
 */
export function useCamera() {
  const showing = ref(false);
  const ready = ref(false);
  const problem = ref("");
  const failed = ref(false);
  const facing = ref("environment");
  const video = ref(null);
  let stream = null;

  function release() {
    for (const track of stream?.getTracks() || []) track.stop();
    stream = null;
    ready.value = false;
  }

  async function start() {
    release();
    problem.value = "";
    failed.value = false;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      problem.value = NO_CAMERA;
      return;
    }
    const asked = facing.value;
    try {
      const started = await navigator.mediaDevices.getUserMedia({ video: { facingMode: asked }, audio: false });
      // Closed, or turned to the other camera, while the browser asked: this one goes off at once.
      if (!showing.value || stream || asked !== facing.value) {
        for (const track of started.getTracks()) track.stop();
        return;
      }
      stream = started;
      if (video.value) video.value.srcObject = stream;
      ready.value = true;
    } catch (failure) {
      release();
      problem.value = failure?.name === "NotAllowedError" ? NOT_ALLOWED : NOT_STARTED;
      failed.value = true;
    }
  }

  function open() {
    showing.value = true;
    return start();
  }

  function close() {
    release();
    showing.value = false;
  }

  function flip() {
    facing.value = facing.value === "environment" ? "user" : "environment";
    return start();
  }

  /** The photo the view shows now, as a JPEG File, the camera turned off; null (with `problem`) when it couldn't. */
  async function take() {
    const frame = video.value;
    if (!ready.value || !frame?.videoWidth) {
      problem.value = NOT_READY;
      return null;
    }
    const canvas = document.createElement("canvas");
    canvas.width = frame.videoWidth;
    canvas.height = frame.videoHeight;
    canvas.getContext("2d").drawImage(frame, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) {
      problem.value = NOT_TAKEN;
      return null;
    }
    close();
    return new File([blob], photoName(new Date()), { type: "image/jpeg" });
  }

  // The view may come after the camera (a dialog's body is made as it opens): it shows the camera as it does.
  watch(video, (element) => {
    if (element && stream) element.srcObject = stream;
  });
  onScopeDispose(release);
  return { showing, ready, problem, failed, facing, video, open, close, flip, take };
}
