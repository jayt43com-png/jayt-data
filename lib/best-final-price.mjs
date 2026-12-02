const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function toNonNegInt(value) {
  if (!isFiniteNumber(value) || value <= 0) return 0;
  return Math.floor(value);
}

function parseTimestamp(value) {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function resolvePlatformRule(rules, platform) {
  if (!rules || typeof rules !== 'object' || typeof platform !== 'string' || platform === '') {
    return null;
  }
  const map = rules.platforms && typeof rules.platforms === 'object' ? rules.platforms : rules;
  if (!Object.prototype.hasOwnProperty.call(map, platform)) {
    return null;
  }
  const rule = map[platform];
  return rule && typeof rule === 'object' ? rule : null;
}

function getVnHourFraction(nowMs) {
  const vnDate = new Date(nowMs + VN_OFFSET_MS);
  return (
    vnDate.getUTCHours() +
    vnDate.getUTCMinutes() / 60 +
    vnDate.getUTCSeconds() / 3600 +
    vnDate.getUTCMilliseconds() / 3600000
  );
}

function isInWindow(windowObj, vnHourFraction) {
  if (!windowObj || typeof windowObj !== 'object') return true;
  const { fromHour, toHour } = windowObj;
  if (!isFiniteNumber(fromHour) || !isFiniteNumber(toHour)) return true;
  if (fromHour === toHour) return false;
  if (fromHour < toHour) {
    return vnHourFraction >= fromHour && vnHourFraction < toHour;
  }
  return vnHourFraction >= fromHour || vnHourFraction < toHour;
}

function getStepLimit(platformRule, step) {
  if (!platformRule) return 0;
  if (step === 'shop') return toNonNegInt(platformRule.maxShop);
  if (step === 'platform') return toNonNegInt(platformRule.maxPlatform);
  if (step === 'freeship') {
    if (platformRule.freeshipDeductsShip !== true) return 0;
    return toNonNegInt(platformRule.maxFreeship);
  }
  if (step === 'any') return toNonNegInt(platformRule.maxAny);
  if (step === 'wallet') return platformRule.walletOffer === true ? 1 : 0;
  return 0;
}

function getEffectiveScope(coupon, platformRule) {
  const rawScope = coupon.scope;
  if (rawScope === 'bonus' && platformRule && typeof platformRule.bonusCountsAs === 'string') {
    return platformRule.bonusCountsAs;
  }
  return rawScope;
}

function couponMatchesStep(coupon, step, platformRule) {
  const effectiveScope = getEffectiveScope(coupon, platformRule);
  if (step === 'any') {
    if (effectiveScope === 'freeship') {
      return platformRule?.freeshipDeductsShip === true;
    }
    return (
      effectiveScope === 'shop' ||
      effectiveScope === 'platform' ||
      effectiveScope === 'bonus' ||
      effectiveScope === 'any'
    );
  }
  return effectiveScope === step;
}

function matchesScopeId(coupon, item, platformRule) {
  const { scopeId } = coupon;
  if (scopeId === null || scopeId === undefined) return true;
  const effectiveScope = getEffectiveScope(coupon, platformRule);

  const matchesValue = (expected, actual) => {
    if (actual === null || actual === undefined) return false;
    if (Array.isArray(expected)) return expected.includes(actual);
    return expected === actual;
  };

  if (effectiveScope === 'shop') {
    return matchesValue(scopeId, item.shopId);
  }
  if (effectiveScope === 'platform' || effectiveScope === 'bonus') {
    return matchesValue(scopeId, item.categoryId);
  }
  return matchesValue(scopeId, item.shopId) || matchesValue(scopeId, item.categoryId);
}

function computeRawDiscount(type, value, capVnd, basePrice) {
  if (!isFiniteNumber(value) || value <= 0) return 0;
  if (type === 'fixed') {
    const capped = isFiniteNumber(capVnd) && capVnd >= 0 ? Math.min(value, capVnd) : value;
    return Math.floor(capped);
  }
  if (type === 'percent') {
    if (!isFiniteNumber(capVnd) || capVnd < 0) return 0;
    const raw = (basePrice * value) / 100;
    return Math.floor(Math.min(raw, capVnd));
  }
  return 0;
}

function pushUniqueMaybe(maybeList, seen, entry) {
  const key = `${entry.ma}::${entry.lyDo}`;
  if (seen.has(key)) return;
  seen.add(key);
  maybeList.push(entry);
}

function normalizeShipFee(shipFeeVnd) {
  if (shipFeeVnd === null || shipFeeVnd === undefined) return null;
  if (!isFiniteNumber(shipFeeVnd) || shipFeeVnd < 0) return null;
  return shipFeeVnd;
}

function computeCore(item, vouchers, walletOffers, rules, ctx, internalOpts = {}) {
  if (!item || typeof item !== 'object') return null;
  if (!isFiniteNumber(item.priceVnd) || item.priceVnd <= 0) return null;

  const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
  const safeVouchers = Array.isArray(vouchers) ? vouchers : [];
  const safeWalletOffers = Array.isArray(walletOffers) ? walletOffers : [];

  const nowMs = parseTimestamp(safeCtx.now) ?? Date.now();
  const vnHourFraction = getVnHourFraction(nowMs);
  const platformRule = resolvePlatformRule(rules, item.platform);
  const allowedToDisplay = platformRule?.verified === true;
  const order = Array.isArray(platformRule?.order) ? platformRule.order : [];
  const shipFeeVnd = normalizeShipFee(item.shipFeeVnd);

  const steps = [];
  const needs = [];
  const maybe = [];
  const maybeSeen = new Set();
  const usedCouponIndexes = new Set();

  let currentPrice = item.priceVnd;
  let hasThresholdMiss = false;

  const activeCouponSteps = order.filter((step) => step !== 'wallet' && getStepLimit(platformRule, step) > 0);

  const eligibleCoupons = [];
  for (let index = 0; index < safeVouchers.length; index += 1) {
    const coupon = safeVouchers[index];
    if (!coupon || typeof coupon !== 'object') continue;
    if (coupon.platform != null && coupon.platform !== item.platform) continue;
    if (coupon.type !== 'fixed' && coupon.type !== 'percent') continue;
    if (!isFiniteNumber(coupon.value) || coupon.value <= 0) continue;

    const applicableToAnyOrderStep = activeCouponSteps.some((step) =>
      couponMatchesStep(coupon, step, platformRule)
    );
    if (!applicableToAnyOrderStep) continue;

    if (coupon.expiresAt !== null && coupon.expiresAt !== undefined) {
      const expMs = parseTimestamp(coupon.expiresAt);
      if (expMs === null || expMs <= nowMs) continue;
    }

    if (coupon.remaining !== null && coupon.remaining !== undefined) {
      if (!isFiniteNumber(coupon.remaining) || coupon.remaining <= 0) continue;
    }

    if (!matchesScopeId(coupon, item, platformRule)) continue;

    const ma = coupon.code ?? '';

    if (coupon.newOnly === true) {
      if (safeCtx.customer === 'old') continue;
      if (safeCtx.customer !== 'new') {
        pushUniqueMaybe(maybe, maybeSeen, {
          ma,
          lyDo: 'chi_khach_moi',
          ghiChu: 'chỉ áp cho khách mới',
        });
        continue;
      }
    }

    if (coupon.window && typeof coupon.window === 'object') {
      if (!isInWindow(coupon.window, vnHourFraction)) {
        const fromHour = isFiniteNumber(coupon.window.fromHour) ? coupon.window.fromHour : 0;
        pushUniqueMaybe(maybe, maybeSeen, {
          ma,
          lyDo: 'khung_gio',
          ghiChu: `từ ${fromHour}h`,
        });
        continue;
      }
    }

    if (coupon.minSpendVnd === null || coupon.minSpendVnd === undefined) {
      pushUniqueMaybe(maybe, maybeSeen, {
        ma,
        lyDo: 'thieu_nguong',
        ghiChu: 'chưa rõ đơn tối thiểu',
      });
      continue;
    }
    if (!isFiniteNumber(coupon.minSpendVnd) || coupon.minSpendVnd < 0) continue;

    if (coupon.type === 'percent') {
      if (coupon.capVnd === null || coupon.capVnd === undefined) {
        pushUniqueMaybe(maybe, maybeSeen, {
          ma,
          lyDo: 'thieu_tran',
          ghiChu: 'chưa rõ mức giảm tối đa',
        });
        continue;
      }
      if (!isFiniteNumber(coupon.capVnd) || coupon.capVnd < 0) continue;
    } else if (coupon.capVnd !== null && coupon.capVnd !== undefined) {
      if (!isFiniteNumber(coupon.capVnd) || coupon.capVnd < 0) continue;
    }

    if (coupon.scope === 'freeship' && shipFeeVnd === null) {
      pushUniqueMaybe(maybe, maybeSeen, {
        ma,
        lyDo: 'chua_ro_phi_ship',
        ghiChu: 'chưa rõ phí giao hàng',
      });
      continue;
    }

    eligibleCoupons.push({ coupon, index });
  }

  for (const step of order) {
    const limit = getStepLimit(platformRule, step);
    if (limit <= 0) continue;

    if (step === 'wallet') {
      const owned = Array.isArray(safeCtx.ownedWallets) ? safeCtx.ownedWallets : null;
      const walletCandidates = [];

      for (let index = 0; index < safeWalletOffers.length; index += 1) {
        const offer = safeWalletOffers[index];
        if (!offer || typeof offer !== 'object') continue;

        const platformOk =
          offer.platforms === 'ALL_VIA_GATEWAY' ||
          (Array.isArray(offer.platforms) && offer.platforms.includes(item.platform));
        if (!platformOk) continue;

        if (offer.expiresAt !== null && offer.expiresAt !== undefined) {
          const expMs = parseTimestamp(offer.expiresAt);
          if (expMs === null || expMs <= nowMs) continue;
        }

        const needLabel = offer.needs || offer.id || '';

        if (owned !== null) {
          const hasWallet =
            (offer.needs && owned.includes(offer.needs)) ||
            (offer.id && owned.includes(offer.id));
          if (!hasWallet) continue;
        }

        if (offer.window && typeof offer.window === 'object') {
          if (!isInWindow(offer.window, vnHourFraction)) {
            const fromHour = isFiniteNumber(offer.window.fromHour) ? offer.window.fromHour : 0;
            pushUniqueMaybe(maybe, maybeSeen, {
              ma: needLabel,
              lyDo: 'khung_gio',
              ghiChu: `từ ${fromHour}h`,
            });
            continue;
          }
        }

        const hasTiers = Array.isArray(offer.tiers) && offer.tiers.length > 0;
        const isUpTo =
          offer.upTo === true ||
          offer.isUpTo === true ||
          offer.type === 'upTo' ||
          offer.type === 'up_to';

        if (hasTiers) {
          const validTiers = offer.tiers.filter(
            (t) => t && typeof t === 'object' && isFiniteNumber(t.minSpendVnd) && t.minSpendVnd >= 0
          );
          if (validTiers.length === 0) {
            pushUniqueMaybe(maybe, maybeSeen, {
              ma: needLabel,
              lyDo: 'thieu_bac_vi',
              ghiChu: 'chưa rõ bậc ưu đãi',
            });
            continue;
          }

          const qualifying = validTiers.filter((t) => currentPrice >= t.minSpendVnd);
          if (qualifying.length === 0) {
            hasThresholdMiss = true;
            continue;
          }

          qualifying.sort((a, b) => {
            if (b.minSpendVnd !== a.minSpendVnd) return b.minSpendVnd - a.minSpendVnd;
            const aVal = a.minValue ?? a.value ?? a.discountVnd ?? 0;
            const bVal = b.minValue ?? b.value ?? b.discountVnd ?? 0;
            return aVal - bVal;
          });

          const chosenTier = qualifying[0];
          const tierType = chosenTier.type ?? offer.type ?? 'fixed';
          const tierValue = chosenTier.minValue ?? chosenTier.value ?? chosenTier.discountVnd;
          const tierCap = chosenTier.capVnd ?? offer.capVnd ?? null;

          if (tierType === 'percent' && (tierCap === null || tierCap === undefined)) {
            pushUniqueMaybe(maybe, maybeSeen, {
              ma: needLabel,
              lyDo: 'thieu_tran',
              ghiChu: 'chưa rõ mức giảm tối đa',
            });
            continue;
          }

          const discount = computeRawDiscount(tierType, tierValue, tierCap, currentPrice);
          const applied = Math.max(0, Math.min(currentPrice, discount));
          if (applied > 0) {
            walletCandidates.push({
              offer,
              needLabel,
              applied,
              rawDiscount: discount,
              minSpendVnd: chosenTier.minSpendVnd,
              index,
            });
          }
          continue;
        }

        if (isUpTo || offer.minSpendVnd === null || offer.minSpendVnd === undefined) {
          pushUniqueMaybe(maybe, maybeSeen, {
            ma: needLabel,
            lyDo: 'thieu_bac_vi',
            ghiChu: 'chưa rõ bậc ưu đãi',
          });
          continue;
        }

        if (!isFiniteNumber(offer.minSpendVnd) || offer.minSpendVnd < 0) continue;

        const offerType = offer.type ?? 'fixed';
        if (offerType === 'percent' && (offer.capVnd === null || offer.capVnd === undefined)) {
          pushUniqueMaybe(maybe, maybeSeen, {
            ma: needLabel,
            lyDo: 'thieu_tran',
            ghiChu: 'chưa rõ mức giảm tối đa',
          });
          continue;
        }

        if (currentPrice < offer.minSpendVnd) {
          hasThresholdMiss = true;
          continue;
        }

        const discount = computeRawDiscount(offerType, offer.value, offer.capVnd, currentPrice);
        const applied = Math.max(0, Math.min(currentPrice, discount));
        if (applied > 0) {
          walletCandidates.push({
            offer,
            needLabel,
            applied,
            rawDiscount: discount,
            minSpendVnd: offer.minSpendVnd,
            index,
          });
        }
      }

      if (walletCandidates.length > 0) {
        walletCandidates.sort((a, b) => {
          if (b.applied !== a.applied) return b.applied - a.applied;
          if (b.rawDiscount !== a.rawDiscount) return b.rawDiscount - a.rawDiscount;
          if (a.minSpendVnd !== b.minSpendVnd) return a.minSpendVnd - b.minSpendVnd;
          return a.index - b.index;
        });

        const winner = walletCandidates[0];
        currentPrice = Math.max(0, currentPrice - winner.applied);
        steps.push({
          loai: 'wallet',
          ma: winner.offer.id || winner.needLabel,
          bot: winner.applied,
        });
        if (winner.needLabel && !needs.includes(winner.needLabel)) {
          needs.push(winner.needLabel);
        }
      }
      continue;
    }

    for (let pick = 0; pick < limit; pick += 1) {
      const candidates = [];

      for (const entry of eligibleCoupons) {
        if (usedCouponIndexes.has(entry.index)) continue;
        const { coupon } = entry;
        if (!couponMatchesStep(coupon, step, platformRule)) continue;

        const isShopStep = getEffectiveScope(coupon, platformRule) === 'shop';
        const spendForCheck =
          isShopStep && isFiniteNumber(internalOpts.shopSpendCapVnd)
            ? Math.min(currentPrice, internalOpts.shopSpendCapVnd)
            : currentPrice;

        if (spendForCheck < coupon.minSpendVnd) {
          hasThresholdMiss = true;
          continue;
        }

        let discount = 0;
        if (coupon.scope === 'freeship') {
          const base = coupon.type === 'percent' ? shipFeeVnd : spendForCheck;
          const nominal = computeRawDiscount(coupon.type, coupon.value, coupon.capVnd, base);
          discount = Math.min(nominal, Math.floor(shipFeeVnd));
        } else {
          discount = computeRawDiscount(coupon.type, coupon.value, coupon.capVnd, spendForCheck);
        }

        const applied = Math.max(0, Math.min(currentPrice, discount));
        if (applied > 0) {
          candidates.push({
            coupon,
            index: entry.index,
            applied,
            rawDiscount: discount,
            minSpendVnd: coupon.minSpendVnd,
          });
        }
      }

      if (candidates.length === 0) break;

      candidates.sort((a, b) => {
        if (b.applied !== a.applied) return b.applied - a.applied;
        if (b.rawDiscount !== a.rawDiscount) return b.rawDiscount - a.rawDiscount;
        if (a.minSpendVnd !== b.minSpendVnd) return a.minSpendVnd - b.minSpendVnd;
        const aNew = a.coupon.newOnly ? 1 : 0;
        const bNew = b.coupon.newOnly ? 1 : 0;
        if (aNew !== bNew) return aNew - bNew;
        const aWin = a.coupon.window ? 1 : 0;
        const bWin = b.coupon.window ? 1 : 0;
        if (aWin !== bWin) return aWin - bWin;
        return a.index - b.index;
      });

      const best = candidates[0];
      usedCouponIndexes.add(best.index);
      currentPrice = Math.max(0, currentPrice - best.applied);
      steps.push({
        loai: best.coupon.scope || step,
        ma: best.coupon.code ?? '',
        bot: best.applied,
      });
    }
  }

  const anchorUsed =
    isFiniteNumber(item.listPriceVnd) &&
    item.listPriceVnd > 0 &&
    isFiniteNumber(safeCtx.median30Vnd) &&
    safeCtx.median30Vnd > 0 &&
    item.listPriceVnd * 10 <= safeCtx.median30Vnd * 13;

  let hint = null;
  if (
    !internalOpts.skipHint &&
    hasThresholdMiss &&
    Array.isArray(safeCtx.extraItems) &&
    safeCtx.extraItems.length > 0
  ) {
    let bestHint = null;
    for (const extra of safeCtx.extraItems) {
      if (!extra || typeof extra !== 'object') continue;
      if (!isFiniteNumber(extra.priceVnd) || extra.priceVnd <= 0) continue;
      if (extra.platform != null && extra.platform !== item.platform) continue;

      const sameShop =
        extra.shopId == null || item.shopId == null || extra.shopId === item.shopId;
      const cartItem = {
        ...item,
        priceVnd: item.priceVnd + extra.priceVnd,
      };
      const cartResult = computeCore(
        cartItem,
        safeVouchers,
        safeWalletOffers,
        rules,
        { ...safeCtx, extraItems: [] },
        {
          skipHint: true,
          shopSpendCapVnd: sameShop ? undefined : item.priceVnd,
        }
      );

      if (cartResult && cartResult.priceVnd < currentPrice) {
        if (
          !bestHint ||
          cartResult.priceVnd < bestHint.cartPriceVnd ||
          (cartResult.priceVnd === bestHint.cartPriceVnd &&
            extra.priceVnd < bestHint.addPriceVnd)
        ) {
          bestHint = {
            extraItem: extra,
            addPriceVnd: extra.priceVnd,
            cartPriceVnd: cartResult.priceVnd,
            savedVnd: currentPrice - cartResult.priceVnd,
            steps: cartResult.steps,
          };
        }
      }
    }
    hint = bestHint;
  }

  return {
    priceVnd: currentPrice,
    allowed_to_display: allowedToDisplay,
    steps,
    needs,
    maybe,
    anchorUsed,
    hint,
    computedAt: new Date(nowMs).toISOString(),
  };
}

export function bestFinalPrice(item, vouchers = [], walletOffers = [], rules = null, ctx = {}) {
  return computeCore(item, vouchers, walletOffers, rules, ctx);
}

export default bestFinalPrice;
