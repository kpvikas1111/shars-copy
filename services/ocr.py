import re
from services.storage import normalize_course


def extract_amounts(text: str) -> list:
    amounts = []
    for m in re.finditer(r"(?:₹|rs\.?|inr)?\s*(\d+(?:[.,]\d+)?)\s*(lakhs?|lacs?|lpa|l\b|k\b)?", text, flags=re.I):
        raw_num = m.group(1).replace(",", "")
        unit = (m.group(2) or "").lower()
        try:
            val = float(raw_num)
        except ValueError:
            continue
        if unit in {"lakh", "lakhs", "lac", "lacs", "lpa", "l"}:
            val *= 100000
        elif unit == "k":
            val *= 1000
        elif val < 100:
            continue
        if 10000 <= val <= 50000000:
            amounts.append(int(val))
    return amounts


def ocr_parse_lines(raw_text: str, default_stream: str = "Engineering & Technology") -> list:
    courses = []
    for idx, line in enumerate(str(raw_text or "").splitlines()):
        clean_ln = re.sub(r"^\s*[\d\W]{1,4}\s+", "", line.strip())
        if len(clean_ln) < 3:
            continue
        nums = extract_amounts(clean_ln)
        if not nums:
            continue
        course_name = re.sub(r"(?:₹|rs\.?|inr|\d[\d,\.]*\s*(?:lakhs?|lacs?|lpa|l\b|k\b)?).*$", "", clean_ln, flags=re.I).strip(" -:|–—\t")
        if len(course_name) < 3 or any(noise in course_name.lower() for noise in ("bengaluru", "bangalore", "yelahanka", "road", "pin", "5600")):
            continue
        yr_fee = nums[0]
        our_yr = nums[1] if len(nums) >= 2 else yr_fee
        tot_pkg = nums[2] if len(nums) >= 3 else yr_fee * 4
        our_pkg = nums[3] if len(nums) >= 4 else our_yr * 4
        courses.append(normalize_course({
            "name": course_name,
            "stream": default_stream,
            "duration_years": 4,
            "year_wise_fee": yr_fee,
            "our_year_wise_fee": our_yr,
            "total_package": tot_pkg,
            "our_total_package": our_pkg,
        }, idx=idx, default_stream=default_stream))
    return courses
