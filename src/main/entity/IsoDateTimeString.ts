/**
 * IsoDateTimeString.ts —— 严格 ISO 8601 日期字符串类型
 *
 * 存字符串不存 Date 对象的理由：严格 ISO 格式按字典序排序 = 按时间排序，
 * 需要时间运算时再 Date.parse 转换。
 */

/** 严格 ISO 8601 日期字符串：2026-09-28T22:26:23+08:00 */
export type IsoDateTimeString = string;
