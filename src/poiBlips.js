// Generates crisp 24x24 CSS px (48x48 @2x) GTA San Andreas square radar blip icons

function drawBlipCanvas(drawIconFn, bgColor = '#141614', borderColor = '#000000') {
  const size = 48; // @2x for 24x24px display size
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Thick border (2.5px CSS -> 5px @2x)
  ctx.fillStyle = borderColor;
  ctx.fillRect(0, 0, size, size);

  // Square interior
  ctx.fillStyle = bgColor;
  ctx.fillRect(5, 5, size - 10, size - 10);

  // Subtle inner pixel edge
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(5.5, 5.5, size - 11, size - 11);

  drawIconFn(ctx, size);
  return ctx.getImageData(0, 0, size, size);
}

// Fuel pump icon (bright orange/yellow)
function drawFuelIcon(ctx) {
  ctx.fillStyle = '#ff9e1b';
  ctx.strokeStyle = '#ff9e1b';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.fillRect(14, 13, 14, 22);
  ctx.fillStyle = '#141614';
  ctx.fillRect(17, 16, 8, 6);

  ctx.fillStyle = '#ffcc00';
  ctx.fillRect(13, 12, 16, 3);

  ctx.fillStyle = '#ff9e1b';
  ctx.fillRect(12, 34, 18, 3);

  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(28, 20);
  ctx.lineTo(32, 20);
  ctx.lineTo(32, 31);
  ctx.lineTo(35, 31);
  ctx.lineTo(35, 16);
  ctx.lineTo(32, 14);
  ctx.stroke();
}

// Pay 'n' Spray wrench icon (white)
function drawServiceIcon(ctx) {
  ctx.save();
  ctx.translate(24, 24);
  ctx.rotate(-Math.PI / 4);

  ctx.fillStyle = '#f5f5f5';
  ctx.fillRect(-3.2, -4, 6.4, 17);
  ctx.beginPath();
  ctx.arc(0, 13, 3.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, -8.5, 7.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#141614';
  ctx.fillRect(-3, -17, 6, 8.5);
  ctx.restore();
}

// Burger Shot / Cluckin' Bell burger icon
function drawFoodIcon(ctx) {
  ctx.fillStyle = '#f0a830';
  ctx.beginPath();
  ctx.arc(24, 20, 10, Math.PI, 0);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#fff3c4';
  ctx.fillRect(20, 14, 2, 2);
  ctx.fillRect(25, 13, 2, 2);
  ctx.fillRect(27, 16, 2, 2);

  ctx.fillStyle = '#6ec94b';
  ctx.fillRect(13, 21, 22, 3);

  ctx.fillStyle = '#8c3b1e';
  ctx.fillRect(13, 25, 22, 4.5);

  ctx.fillStyle = '#ffcc00';
  ctx.fillRect(15, 24, 18, 2);

  ctx.fillStyle = '#e09624';
  ctx.fillRect(14, 30.5, 20, 4.5);
}

// Saved Place: Home / Save House (GTA SA house silhouette)
function drawHomeIcon(ctx) {
  ctx.fillStyle = '#eceff4';
  ctx.beginPath();
  ctx.moveTo(24, 11);
  ctx.lineTo(36, 22);
  ctx.lineTo(32, 22);
  ctx.lineTo(32, 35);
  ctx.lineTo(16, 35);
  ctx.lineTo(16, 22);
  ctx.lineTo(12, 22);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#1d2026';
  ctx.fillRect(21, 25, 6, 10);
}

// Saved Place: Work / Briefcase
function drawWorkIcon(ctx) {
  ctx.strokeStyle = '#eceff4';
  ctx.lineWidth = 3;
  ctx.strokeRect(19, 13, 10, 5);

  ctx.fillStyle = '#eceff4';
  ctx.fillRect(12, 18, 24, 16);

  ctx.fillStyle = '#1d2026';
  ctx.fillRect(12, 24, 24, 2.5);
  ctx.fillStyle = '#b0b4ba';
  ctx.fillRect(22, 23, 4, 5);
}

// Saved Place: Generic Star/Pin
function drawPinStarIcon(ctx) {
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  const cx = 24;
  const cy = 24;
  const outer = 11.5;
  const inner = 5;
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

export function registerGtaPoiBlips(map) {
  const icons = {
    'blip-fuel': drawBlipCanvas(drawFuelIcon),
    'blip-service': drawBlipCanvas(drawServiceIcon),
    'blip-food': drawBlipCanvas(drawFoodIcon),
    'saved-home': drawBlipCanvas(drawHomeIcon, '#23272e'),
    'saved-garage': drawBlipCanvas(drawServiceIcon, '#23272e'),
    'saved-fuel': drawBlipCanvas(drawFuelIcon, '#23272e'),
    'saved-work': drawBlipCanvas(drawWorkIcon, '#23272e'),
    'saved-pin': drawBlipCanvas(drawPinStarIcon, '#23272e')
  };

  for (const [id, imageData] of Object.entries(icons)) {
    if (!map.hasImage(id)) {
      map.addImage(id, imageData, { pixelRatio: 2 });
    }
  }
}

export function getPoiCategoryMeta(poiClass) {
  if (poiClass === 'fuel') {
    return { category: 'АЗС', fallbackName: 'Автозаправка' };
  }
  if (['car_repair', 'car_wash', 'car'].includes(poiClass)) {
    return { category: 'АВТОСЕРВИС / СТО', fallbackName: 'Автосервис' };
  }
  return { category: 'КАФЕ / ЕДА', fallbackName: 'Кафе / Ресторан' };
}
