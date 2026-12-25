/**
 * The page behind tools/water.mjs. It cuts the water out of the map with the module's own code, draws it with the module's own
 * shader, and sends the results back to the tool.
 */
import { cutWater } from "../../scripts/cut.mjs";
import { NOISE, currentSheet, findCurrent, followed, noiseSheet } from "../../scripts/flow.mjs";
import { layPlan } from "../../scripts/plan.mjs";
import { FRAGMENT, VERTEX, blurFor } from "../../scripts/shader.mjs";

const send = async (name, body) => {
  const response = await fetch(`/result/${encodeURIComponent(name)}`, { method: "POST", body });
  if ( !response.ok ) throw new Error(await response.text());
};
const toBlob = (canvas, type, quality) => new Promise(done => canvas.toBlob(done, type, quality));
const newCanvas = (width, height) => Object.assign(document.createElement("canvas"), { width, height });

async function loadPicture(address) {
  const image = new Image();
  image.src = address;
  await image.decode();
  return image;
}

function makeProgram(gl) {
  const program = gl.createProgram();
  for ( const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] ) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if ( !gl.getShaderParameter(shader, gl.COMPILE_STATUS) ) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if ( !gl.getProgramParameter(program, gl.LINK_STATUS) ) throw new Error(gl.getProgramInfoLog(program));
  return program;
}

function makeTexture(gl, { source, width, height, repeat = false, small = false }) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !width);
  if ( width ) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  for ( const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T] ) gl.texParameteri(gl.TEXTURE_2D, side, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, small ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  if ( small ) gl.generateMipmap(gl.TEXTURE_2D);
  return texture;
}

/** Draw all water at one moment on a canvas that shows a part of the map: left, top, and how many squares across. */
function makeDrawing(waters, [left, top, across], width, height) {
  const canvas = newCanvas(width, height), gl = canvas.getContext("webgl2", { premultipliedAlpha: true, preserveDrawingBuffer: true });
  const program = makeProgram(gl), place = name => gl.getUniformLocation(program, name), noise = makeTexture(gl, { source: noiseSheet(), width: NOISE, height: NOISE, repeat: true });
  const ready = waters.map(({ at, water, picture }) => {
    const current = findCurrent(water);
    return { at, water, art: makeTexture(gl, { source: picture, small: true }), blur: blurFor(picture.width / at[2]),
      current: makeTexture(gl, { source: currentSheet(current), width: current.cols, height: current.rows }) };
  });
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const spot = gl.getAttribLocation(program, "aVertexPosition");
  gl.enableVertexAttribArray(spot);
  gl.vertexAttribPointer(spot, 2, gl.FLOAT, false, 0, 0);
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const down = (across * height) / width;
  gl.uniformMatrix3fv(place("projectionMatrix"), false, [2 / across, 0, 0, 0, -2 / down, 0, -1 - ((2 * left) / across), 1 + ((2 * top) / down), 1]);
  return { canvas, draw(time) {
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for ( const { at, water, art, current, blur } of ready ) {
      for ( const [i, [name, texture]] of [["waterArt", art], ["waterCurrent", current], ["waterNoise", noise]].entries() ) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(place(name), i);
      }
      gl.uniformMatrix3fv(place("translationMatrix"), false, [at[2], 0, 0, 0, at[3], 0, at[0], at[1], 1]);
      gl.uniform2f(place("waterSize"), at[2], at[3]);
      gl.uniform4f(place("waterFrame"), 0, 0, 1, 1);
      for ( const [name, value] of [["Time", time], ["Speed", water.speed], ["Shine", water.shine], ["Foam", water.foam], ["Blur", blur]] ) gl.uniform1f(place(`water${name}`), value);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.finish();
  } };
}

/** The current as arrows over the map, to check that it goes the right way. */
function drawArrows(drawing, waters, scale, [left, top]) {
  drawing.lineWidth = 1.5;
  for ( const { at, water } of waters ) {
    const { cols, rows, cells, across, down } = findCurrent(water);
    const step = Math.max(1, Math.round(cells * Math.max(0.5, 36 / scale)));
    for ( let row = step >> 1; row < rows; row += step ) {
      for ( let col = step >> 1; col < cols; col += step ) {
        const i = (row * cols) + col, speed = Math.hypot(across[i], down[i]);
        if ( speed < 0.02 ) continue;
        const x = (at[0] + ((col + 0.5) / cells) - left) * scale, y = (at[1] + ((row + 0.5) / cells) - top) * scale;
        const dx = (across[i] * scale * step * 0.4) / cells, dy = (down[i] * scale * step * 0.4) / cells;
        drawing.strokeStyle = drawing.fillStyle = "#ffef60";
        drawing.beginPath();
        drawing.moveTo(x - dx, y - dy);
        drawing.lineTo(x + dx, y + dy);
        drawing.stroke();
        drawing.beginPath();
        drawing.arc(x + dx, y + dy, 3, 0, 7);
        drawing.fill();
      }
    }
  }
}

async function main() {
  const { plan, views, frames, rate, size: [width, height], start, still } = await (await fetch("/job")).json();
  const map = await loadPicture("/map"), pixels = map.naturalWidth / plan.size[0], waters = [];
  for ( const { name, at, water, cut } of layPlan(plan) ) {
    const box = at.map(value => Math.round(value * pixels)), picture = newCanvas(box[2], box[3]), drawing = picture.getContext("2d", { willReadFrequently: true });
    drawing.drawImage(map, box[0], box[1], box[2], box[3], 0, 0, box[2], box[3]);
    const cutout = drawing.getImageData(0, 0, box[2], box[3]), share = cutWater(cutout.data, box[2], box[3], cut, pixels);
    drawing.putImageData(cutout, 0, 0);
    waters.push({ name, at, water, picture });
    await send(`cut:${name}`, await toBlob(picture, "image/webp", 0.92));
    await send(`info:${name}`, JSON.stringify({ at, water, share, follows: (water.flow === null) ? 1 : followed(water, findCurrent(water)) }));
  }
  for ( const [number, view] of views.entries() ) {
    const [left, top, across] = view, scale = width / across;
    const { canvas, draw } = makeDrawing(waters, view, width, height), whole = newCanvas(width, height), drawing = whole.getContext("2d");
    const ground = () => { drawing.imageSmoothingQuality = "high"; drawing.drawImage(map, -left * scale, -top * scale, plan.size[0] * scale, plan.size[1] * scale); };
    for ( let frame = 0; frame < Math.max(1, frames); frame++ ) {
      draw(start + (frame / rate));
      ground();
      drawing.drawImage(canvas, 0, 0);
      if ( frames ) await send(`frame:${number}:${frame}`, await toBlob(whole, "image/jpeg", 0.95));
      else await send(`shot:${number}`, await toBlob(whole, "image/png"));
    }
    if ( frames || !still ) continue;
    ground();
    drawArrows(drawing, waters, scale, view);
    await send(`arrows:${number}`, await toBlob(whole, "image/png"));
    // Only the water, on pink, to see what else was cut out with it.
    drawing.fillStyle = "#ff30c0";
    drawing.fillRect(0, 0, width, height);
    for ( const { at, picture } of waters ) drawing.drawImage(picture, (at[0] - left) * scale, (at[1] - top) * scale, at[2] * scale, at[3] * scale);
    await send(`mask:${number}`, await toBlob(whole, "image/png"));
  }
  await send("done", "");
}

main().catch(error => send("error", error.problems?.join("\n") ?? error.stack ?? String(error)));
