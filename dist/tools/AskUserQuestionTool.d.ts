/**
 * AskUserQuestionTool — Interactive user questioning for Cray Code.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const ASK_USER_QUESTION_TOOL_NAME = "ask_user";
export declare const AskUserQuestionTool: ToolDef<z.ZodObject<{
    questions: z.ZodArray<z.ZodObject<{
        question: z.ZodString;
        header: z.ZodString;
        options: z.ZodArray<z.ZodObject<{
            label: z.ZodString;
            description: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            description: string;
            label: string;
        }, {
            description: string;
            label: string;
        }>, "many">;
        multiSelect: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    }, "strip", z.ZodTypeAny, {
        options: {
            description: string;
            label: string;
        }[];
        question: string;
        header: string;
        multiSelect: boolean;
    }, {
        options: {
            description: string;
            label: string;
        }[];
        question: string;
        header: string;
        multiSelect?: boolean | undefined;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    questions: {
        options: {
            description: string;
            label: string;
        }[];
        question: string;
        header: string;
        multiSelect: boolean;
    }[];
}, {
    questions: {
        options: {
            description: string;
            label: string;
        }[];
        question: string;
        header: string;
        multiSelect?: boolean | undefined;
    }[];
}>, string>;
//# sourceMappingURL=AskUserQuestionTool.d.ts.map