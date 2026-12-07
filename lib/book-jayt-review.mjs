export const TIKI_PRODUCT_ID_RE = /^tiki:\d+:\d+$/;

function countWords(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

export function isValidTikiProductId(value) {
  return typeof value === 'string' && TIKI_PRODUCT_ID_RE.test(value);
}

// 06/12 TĐH: sách Lazada trên kệ có id lazada:lazada:<số>; bài review gắn đúng id đó.
export const LAZADA_BOOK_ID_RE = /^lazada:lazada:\d+$/;

export function isValidReviewQuote(quote) {
  if (quote === null) return true;
  if (!quote || typeof quote !== 'object') return false;
  return quote.verified === true
    && typeof quote.text === 'string'
    && quote.text.trim().length > 0
    && !quote.text.includes('!')
    && countWords(quote.text) <= 22
    && typeof quote.url === 'string'
    && /^https:\/\//.test(quote.url.trim());
}

function cloneReview(rv) {
  const copy = {
    ...rv,
    basis: [...rv.basis],
    quote: rv.quote ? { ...rv.quote } : null
  };
  if (Array.isArray(rv.value)) {
    copy.value = [...rv.value];
  }
  return copy;
}

export function attachBookJaytReviews(books, doc) {
  if (!Array.isArray(books)) return [];
  const items = doc && Array.isArray(doc.items) ? doc.items : [];
  const byProductId = new Map();
  const bySpid = new Map(); // 06/12 TĐH: kệ books dùng id tiki:book-tiki-<spid>

  for (const rv of items) {
    if (!rv || typeof rv !== 'object') continue;
    const isLazada = typeof rv.product_id === 'string' && LAZADA_BOOK_ID_RE.test(rv.product_id);
    if (!isValidTikiProductId(rv.product_id) && !isLazada) continue;
    if (typeof rv.whyChoose !== 'string' || !rv.whyChoose.trim()) continue;
    if (!Array.isArray(rv.basis) || rv.basis.length === 0) continue;

    const safeReview = {
      ...rv,
      basis: [...rv.basis],
      quote: rv.quote && isValidReviewQuote(rv.quote) ? { ...rv.quote } : null
    };
    if (Array.isArray(rv.value)) {
      safeReview.value = [...rv.value];
    }
    byProductId.set(rv.product_id, safeReview);
    if (!isLazada) bySpid.set(rv.product_id.split(':')[2], safeReview);
  }

  return books.map((book) => {
    if (!book || typeof book !== 'object') return book;
    const spidM = /^tiki:book-tiki-(\d+)$/.exec(String(book.id || ''));
    const matched = isValidTikiProductId(book.product_id)
      ? byProductId.get(book.product_id)
      : (spidM ? bySpid.get(spidM[1]) : (LAZADA_BOOK_ID_RE.test(String(book.id || '')) ? byProductId.get(String(book.id)) : undefined));
    return matched ? { ...book, jaytReview: cloneReview(matched) } : { ...book };
  });
}

// 08/12 TĐH (Chủ tịch: "review sách chưa nối?"): trang thật đọc snapshot D1, không đọc gói tĩnh, nên review chỉ gắn ở
// export-studio-bundle thì khách thấy 0/48. Bản gọn cho snapshot: chỉ trường khối "JayT đánh giá" dùng, mọi câu qua gate
// (copyGate). whyChoose trượt hoặc không còn dòng căn cứ nào thì bỏ cả bài; dòng phụ (forWho, value...) trượt thì bỏ riêng dòng đó.
const SNAPSHOT_REVIEW_TEXT = ['verdict', 'whenToRead', 'whyChoose', 'future', 'forWho', 'notFor'];
const cleanLine = value => typeof value === 'string' && value.trim() && !/[\r\n<>]/.test(value) ? value.trim() : null;

export function snapshotBookReview(review, gate) {
  if (!review || typeof review !== 'object' || typeof gate !== 'function') return null;
  const out = {};
  for (const key of SNAPSHOT_REVIEW_TEXT) {
    const line = cleanLine(review[key]);
    if (line && gate(line)) out[key] = line;
  }
  if (!out.whyChoose) return null;
  const basis = (Array.isArray(review.basis) ? review.basis : []).map(cleanLine).filter(line => line && gate(line)).slice(0, 6);
  if (!basis.length) return null;
  out.basis = basis;
  if (Array.isArray(review.value)) {
    const value = review.value.map(cleanLine).filter(line => line && gate(line)).slice(0, 3);
    if (value.length) out.value = value;
  }
  const quoteText = review.quote && isValidReviewQuote(review.quote) ? cleanLine(review.quote.text) : null;
  if (quoteText && gate(quoteText) && /^https:\/\/[^\s<>]+$/.test(review.quote.url.trim())) {
    out.quote = { verified: true, text: quoteText, url: review.quote.url.trim() };
  }
  return out;
}

export function attachSnapshotBookReviews(items, doc, gate) {
  if (!Array.isArray(items)) return [];
  return attachBookJaytReviews(items, doc).map((item) => {
    if (!item || typeof item !== 'object' || !item.jaytReview) return item;
    const { jaytReview, ...rest } = item;
    const slim = snapshotBookReview(jaytReview, gate);
    return slim ? { ...rest, jaytReview: slim } : rest;
  });
}
